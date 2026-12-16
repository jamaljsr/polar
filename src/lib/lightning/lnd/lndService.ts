import { debug } from 'electron-log';
import * as LND from '@lightningpolar/lnd-api';
import { PendingChannel } from 'shared/lndDefaults';
import { LightningNode, LndNode, OpenChannelOptions } from 'shared/types';
import * as PLN from 'lib/lightning/types';
import { InitWalletOptions, LightningService } from 'types';
import { AbortWaitError, waitFor } from 'utils/async';
import { getDefaultCommand } from 'utils/network';
import { lndProxyClient as proxy } from './';
import { mapOpenChannel, mapPendingChannel } from './mappers';

class LndService implements LightningService {
  async getInfo(node: LightningNode): Promise<PLN.LightningNodeInfo> {
    const info = await proxy.getInfo(this.cast(node));
    return {
      pubkey: info.identityPubkey,
      alias: info.alias,
      rpcUrl: (info.uris && info.uris[0]) || '',
      syncedToChain: info.syncedToChain,
      blockHeight: info.blockHeight,
      numActiveChannels: info.numActiveChannels,
      numPendingChannels: info.numPendingChannels,
      numInactiveChannels: info.numInactiveChannels,
    };
  }

  async getBalances(node: LightningNode): Promise<PLN.LightningNodeBalances> {
    const balances = await proxy.getWalletBalance(this.cast(node));
    return {
      total: balances.totalBalance,
      confirmed: balances.confirmedBalance,
      unconfirmed: balances.unconfirmedBalance,
    };
  }

  async getNewAddress(node: LightningNode): Promise<PLN.LightningNodeAddress> {
    return await proxy.getNewAddress(this.cast(node));
  }

  async getChannels(node: LightningNode): Promise<PLN.LightningNodeChannel[]> {
    const { channels: open } = await proxy.listChannels(this.cast(node), {});
    const {
      pendingOpenChannels: opening,
      pendingClosingChannels: closing,
      pendingForceClosingChannels: forceClosing,
      waitingCloseChannels: waitingClose,
    } = await proxy.pendingChannels(this.cast(node));

    const pluckChan = (c: any) => c.channel as PendingChannel;
    const isChanInitiatorLocal = (c: PendingChannel) =>
      c.initiator === LND.Initiator.INITIATOR_LOCAL;
    // merge all of the channel types into one array
    return [
      ...open.filter(c => c.initiator).map(mapOpenChannel),
      ...opening
        .map(pluckChan)
        .filter(isChanInitiatorLocal)
        .map(mapPendingChannel('Opening')),
      ...closing
        .map(pluckChan)
        .filter(isChanInitiatorLocal)
        .map(mapPendingChannel('Closing')),
      ...forceClosing
        .map(pluckChan)
        .filter(isChanInitiatorLocal)
        .map(mapPendingChannel('Force Closing')),
      ...waitingClose
        .map(pluckChan)
        .filter(isChanInitiatorLocal)
        .map(mapPendingChannel('Waiting to Close')),
    ];
  }

  async getPeers(node: LightningNode): Promise<PLN.LightningNodePeer[]> {
    const { peers } = await proxy.listPeers(this.cast(node));
    return peers.map(p => ({
      pubkey: p.pubKey,
      address: p.address,
    }));
  }

  async connectPeers(node: LightningNode, rpcUrls: string[]): Promise<void> {
    const peers = await this.getPeers(node);
    const keys = peers.map(p => p.pubkey);
    const newUrls = rpcUrls.filter(u => !keys.includes(u.split('@')[0]));
    for (const toRpcUrl of newUrls) {
      try {
        const [toPubKey, host] = toRpcUrl.split('@');
        const addr: LND.LightningAddress = { pubkey: toPubKey, host };
        await proxy.connectPeer(this.cast(node), { addr });
      } catch (error: any) {
        debug(
          `Failed to connect peer '${toRpcUrl}' to LND node ${node.name}:`,
          error.message,
        );
      }
    }
  }

  async openChannel({
    from,
    toRpcUrl,
    amount,
    isPrivate,
  }: OpenChannelOptions): Promise<PLN.LightningNodeChannelPoint> {
    const lndFrom = this.cast(from);

    // add peer if not connected already
    await this.connectPeers(lndFrom, [toRpcUrl]);
    // get pubkey of dest node
    const [toPubKey] = toRpcUrl.split('@');

    // open channel
    const req: LND.OpenChannelRequestPartial = {
      nodePubkeyString: toPubKey,
      localFundingAmount: amount,
      private: isPrivate,
    };
    const res = await proxy.openChannel(lndFrom, req);
    const txid =
      res.fundingTxidStr?.toString() ||
      (res.fundingTxidBytes
        ? Buffer.from(res.fundingTxidBytes as unknown as Uint8Array)
            .reverse()
            .toString('hex')
        : '');
    const index = res.outputIndex;
    return { txid, index };
  }

  async closeChannel(node: LightningNode, channelPoint: string): Promise<any> {
    const [txid, txindex] = channelPoint.split(':');
    const req: LND.CloseChannelRequestPartial = {
      channelPoint: {
        fundingTxidBytes: Buffer.from(txid),
        fundingTxidStr: txid,
        outputIndex: parseInt(txindex),
      },
    };
    return await proxy.closeChannel(this.cast(node), req);
  }

  async createInvoice(
    node: LightningNode,
    amount: number,
    memo?: string,
    expiry?: number,
    assetInfo?: {
      nodeId: string;
      scid: string;
      msats: string;
    },
  ): Promise<string> {
    const req: LND.InvoicePartial = {
      value: amount.toString(),
      memo,
      expiry: expiry?.toString(),
    };
    // hop hints are used for creating TAP invoices
    if (assetInfo) {
      // set the msats value instead of sats
      req.value = undefined;
      req.valueMsat = assetInfo.msats;
      // add the hop hint for the asset channel
      const hopHint = await this.createHopHint(node, assetInfo.nodeId, assetInfo.scid);
      req.routeHints = [{ hopHints: [hopHint] }];
    } else {
      // set the private flag to allow payments over private channels
      req.private = true;
    }

    const res = await proxy.createInvoice(this.cast(node), req);
    return res.paymentRequest;
  }

  async payInvoice(
    node: LightningNode,
    invoice: string,
    amount?: number,
    customRecords?: PLN.CustomRecords,
  ): Promise<PLN.LightningNodePayReceipt> {
    let feeLimitSat = 1000;
    if (amount && amount > 1000) {
      feeLimitSat = Math.floor(amount * 0.05);
    }
    const req: LND.SendPaymentRequestPartial = {
      paymentRequest: invoice,
      amt: amount?.toString(),
      feeLimitSat,
      firstHopCustomRecords: customRecords,
      timeoutSeconds: 60,
      maxParts: 16,
    };

    // don't set an amount if the invoice has one set already
    const payReq = await proxy.decodeInvoice(this.cast(node), { payReq: invoice });
    if (parseInt(payReq.numSatoshis) > 0) {
      req.amt = undefined;
    }

    const res = await proxy.payInvoice(this.cast(node), req);

    return {
      amount: parseInt(payReq.numSatoshis),
      preimage: res.paymentPreimage.toString(),
      destination: payReq.destination,
    };
  }

  async decodeInvoice(
    node: LightningNode,
    invoice: string,
  ): Promise<PLN.LightningNodePaymentRequest> {
    const res = await proxy.decodeInvoice(this.cast(node), { payReq: invoice });
    return {
      paymentHash: res.paymentHash,
      amountMsat: res.numMsat,
      expiry: res.expiry,
    };
  }

  async getWalletState(node: LightningNode): Promise<LND.WalletState> {
    const res = await proxy.getState(this.cast(node));
    return res.state;
  }

  async genSeed(node: LightningNode): Promise<string[]> {
    const res = await proxy.genSeed(this.cast(node));
    return res.cipherSeedMnemonic;
  }

  async initWallet(
    node: LightningNode,
    password: string,
    mnemonic: string[],
    options?: InitWalletOptions,
  ): Promise<Buffer> {
    const req: LND.InitWalletRequestPartial = {
      walletPassword: Buffer.from(password, 'utf-8'),
      cipherSeedMnemonic: mnemonic,
    };
    if (options?.channelBackup) {
      // the SCB lets LND trigger data-loss-protection with each peer
      req.channelBackups = {
        multiChanBackup: { multiChanBackup: options.channelBackup },
      };
    }
    if (options?.recoveryWindow !== undefined) {
      req.recoveryWindow = options.recoveryWindow;
    }
    const res = await proxy.initWallet(this.cast(node), req);
    return res.adminMacaroon;
  }

  async unlockWallet(node: LightningNode, password: string): Promise<void> {
    await proxy.unlockWallet(this.cast(node), {
      walletPassword: Buffer.from(password, 'utf-8'),
    });
  }

  /** Returns the funding outpoints of recovered channels that are waiting to close */
  async getRecoveredChannelPoints(node: LightningNode): Promise<string[]> {
    const { waitingCloseChannels } = await proxy.pendingChannels(this.cast(node));
    return waitingCloseChannels
      .map(c => c.channel?.channelPoint)
      .filter((cp): cp is string => !!cp);
  }

  /**
   * Helper function to continually query the LND node until a successful
   * response is received or it times out
   */
  async waitUntilOnline(
    node: LightningNode,
    interval = 3 * 1000, // check every 3 seconds
    timeout = 120 * 1000, // timeout after 120 seconds
  ): Promise<void> {
    // a node started with --noseedbackup creates its own wallet moments after the
    // State service comes up, so NON_EXISTING is just a phase of its startup.
    // Without the flag, the wallet only exists once the user creates it.
    const command =
      node.docker.command || getDefaultCommand(node.implementation, node.version);
    // match the flag itself (litd prefixes it with `lnd.`), not a substring that
    // could appear inside another argument's value such as an alias
    const autoCreatesWallet = /(^|\s)--(lnd\.)?noseedbackup(?=\s|$)/.test(command);

    const effectiveTimeout = this.cast(node).enableTor ? 240 * 1000 : timeout;
    return waitFor(
      async () => {
        const state = await this.getWalletState(node);
        if (state === 'LOCKED') {
          // node is running but needs user action
          throw new AbortWaitError('wallet-locked');
        }
        if (state === 'NON_EXISTING') {
          // the node cannot create the wallet itself, so it needs user action
          if (!autoCreatesWallet) throw new AbortWaitError('wallet-not-initialized');
          throw new Error('waiting for the wallet to be created');
        }
        // RPC_ACTIVE precedes the p2p server starting, so wait for SERVER_ACTIVE
        if (state !== 'SERVER_ACTIVE') {
          throw new Error(`waiting for SERVER_ACTIVE, current state: ${state}`);
        }
        await this.getInfo(node);
      },
      interval,
      effectiveTimeout,
    );
  }

  async addListenerToNode(node: LightningNode): Promise<void> {
    debug('addListenerToNode LndNode on port: ', node.ports.rest);
  }

  async subscribeChannelEvents(
    node: LightningNode,
    callback: (event: PLN.LightningNodeChannelEvent) => void,
  ): Promise<void> {
    debug(`LndService: [stream] ${node.name}: Listening for channel events`);
    const cb = (data: LND.ChannelEventUpdate) => {
      debug(`LndService: [stream] ${node.name}`, data);
      if (data.pendingOpenChannel) {
        callback({ type: 'Pending' });
      } else if (data.activeChannel?.fundingTxidBytes) {
        callback({ type: 'Open' });
      } else if (data.inactiveChannel?.fundingTxidBytes || data.closedChannel) {
        callback({ type: 'Closed' });
      }
    };
    await proxy.subscribeChannelEvents(this.cast(node), cb);
  }

  async removeListener(node: LightningNode): Promise<void> {
    debug('LndService: removeListener', node.name, node.ports.rest);
    proxy.unsubscribeEvents(this.cast(node));
  }

  /**
   * When creating a TAP invoice, we need to add a hop hint because the channel is private
   * and the sender will not be able to find a route without it. The hop hint needs to
   * include additional information about the channel, such as the fee rate and time lock
   * delta.
   */
  private async createHopHint(
    node: LightningNode,
    nodeId: string,
    chanId: string,
  ): Promise<LND.HopHint> {
    // find the asset channel with the peer
    const { channels } = await proxy.listChannels(this.cast(node), {
      peer: Buffer.from(nodeId, 'hex'),
    });
    const channel = channels
      .map(c => ({ chanId: c.chanId, ...mapOpenChannel(c) }))
      .find(c => !!c.assets);
    if (!channel) {
      throw new Error(`No asset channel found with peer ${nodeId}`);
    }
    const info = await proxy.getChanInfo(this.cast(node), {
      chanId: channel.chanId,
    });
    if (!info) {
      throw new Error(`No channel info found for channel ${channel.chanId}`);
    }

    const policy = info.node1Pub === nodeId ? info.node1Policy : info.node2Policy;
    if (!policy) {
      throw new Error(`No channel policy found for channel ${channel.chanId}`);
    }

    return {
      nodeId,
      chanId,
      feeBaseMsat: parseInt(policy.feeBaseMsat),
      feeProportionalMillionths: parseInt(policy.feeRateMilliMsat),
      cltvExpiryDelta: policy.timeLockDelta,
    };
  }

  private cast(node: LightningNode): LndNode {
    if (node.implementation !== 'LND' && node.implementation !== 'litd')
      throw new Error(`LndService cannot be used for '${node.implementation}' nodes`);

    return node as LndNode;
  }
}

export default new LndService();
