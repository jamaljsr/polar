import detectPort from 'detect-port';
import {
  BitcoinNode,
  CLightningNode,
  EclairNode,
  LightningNode,
  LitdNode,
  LndNode,
  NodeImplementation,
  Status,
  TapdNode,
} from 'shared/types';
import { CustomImage, Network } from 'types';
import { defaultRepoState, dockerConfigs } from './constants';
import {
  createBitcoindNetworkNode,
  createCLightningNetworkNode,
  createLitdNetworkNode,
  createLndNetworkNode,
  createNetwork,
  createTapdNetworkNode,
  getCLightningFilePaths,
  getCustomImageCommand,
  getImageCommand,
  getInvoicePayload,
  getLndFilePaths,
  getOpenPortRange,
  getOpenPorts,
  getTapdFilePaths,
  isNodeRunning,
  mapToTapd,
  OpenPorts,
  renameNode,
} from './network';
import { getNetwork, testManagedImages, testNodeDocker } from './tests';
import ComposeFile from 'lib/docker/composeFile';

// literal copies of the default commands from before the data dir flags were
// added in #1402, so a drift in dockerConfigs shows up in the tests
const previousDefaults = {
  bitcoind: [
    'bitcoind',
    '-server=1',
    '-regtest=1',
    '-rpcauth={{rpcUser}}:{{rpcAuth}}',
    '-debug=1',
    '-zmqpubrawblock=tcp://0.0.0.0:28334',
    '-zmqpubrawtx=tcp://0.0.0.0:28335',
    '-zmqpubhashblock=tcp://0.0.0.0:28336',
    '-txindex=1',
    '-dnsseed=0',
    '-rpcbind=0.0.0.0',
    '-rpcallowip=0.0.0.0/0',
    '-rpcport=18443',
    '-rest',
    '-listen=1',
    '-listenonion=0',
    '-fallbackfee=0.0002',
    '-blockfilterindex=1',
    '-peerblockfilters=1',
  ].join('\n  '),
  LND: [
    'lnd',
    '--noseedbackup',
    '--debuglevel=debug',
    '--trickledelay=5000',
    '--alias={{name}}',
    '--externalip={{name}}',
    '--tlsextradomain={{name}}',
    '--tlsextradomain={{containerName}}',
    '--tlsextradomain=host.docker.internal',
    '--listen=0.0.0.0:9735',
    '--rpclisten=0.0.0.0:10009',
    '--restlisten=0.0.0.0:8080',
    '--bitcoin.active',
    '--bitcoin.regtest',
    '--bitcoin.node=bitcoind',
    '--bitcoind.rpchost={{backendName}}',
    '--bitcoind.rpcuser={{rpcUser}}',
    '--bitcoind.rpcpass={{rpcPass}}',
    '--bitcoind.zmqpubrawblock=tcp://{{backendName}}:28334',
    '--bitcoind.zmqpubrawtx=tcp://{{backendName}}:28335',
    '--accept-keysend',
    '--accept-amp',
  ].join('\n  '),
  'c-lightning': [
    'lightningd',
    '--alias={{name}}',
    '--addr={{name}}',
    '--addr=0.0.0.0:9735',
    '--network=regtest',
    '--bitcoin-rpcuser={{rpcUser}}',
    '--bitcoin-rpcpassword={{rpcPass}}',
    '--bitcoin-rpcconnect={{backendName}}',
    '--bitcoin-rpcport=18443',
    '--log-level=debug',
    '--dev-bitcoind-poll=2',
    '--dev-fast-gossip',
    '--grpc-host=0.0.0.0',
    '--grpc-port=11001',
    '--log-file=-',
    '--log-file=/home/clightning/.lightning/debug.log',
    '--clnrest-port=8080',
    '--clnrest-protocol=http',
    '--clnrest-host=0.0.0.0',
    '--clnrest-cors-origins=*',
    '--developer',
  ].join('\n  '),
  tapd: [
    'tapd',
    '--network=regtest',
    '--debuglevel=debug',
    '--tlsextradomain={{name}}',
    '--tlsextradomain={{containerName}}',
    '--rpclisten=0.0.0.0:10029',
    '--restlisten=0.0.0.0:8089',
    '--lnd.host={{lndName}}:10009',
    '--lnd.macaroonpath=/home/tap/.lnd/data/chain/bitcoin/regtest/admin.macaroon',
    '--lnd.tlspath=/home/tap/.lnd/tls.cert',
    '--allow-public-uni-proof-courier',
    '--allow-public-stats',
    '--universe.public-access=rw',
    '--universe.sync-all-assets',
  ].join('\n  '),
  litd: [
    'litd',
    '--httpslisten=0.0.0.0:8443',
    '--enablerest',
    '--uipassword={{litdPass}}',
    '--network=regtest',
    '--lnd-mode=integrated',
    '--pool-mode=disable',
    '--loop-mode=disable',
    '--autopilot.disable',
    '--lnd.noseedbackup',
    '--lnd.debuglevel=debug',
    '--lnd.alias={{name}}',
    '--lnd.externalip={{name}}',
    '--lnd.tlsextradomain={{name}}',
    '--lnd.tlsextradomain={{containerName}}',
    '--lnd.tlsextradomain=host.docker.internal',
    '--lnd.listen=0.0.0.0:9735',
    '--lnd.rpclisten=0.0.0.0:10009',
    '--lnd.restlisten=0.0.0.0:8080',
    '--lnd.bitcoin.active',
    '--lnd.bitcoin.regtest',
    '--lnd.bitcoin.node=bitcoind',
    '--lnd.bitcoind.rpchost={{backendName}}',
    '--lnd.bitcoind.rpcuser={{rpcUser}}',
    '--lnd.bitcoind.rpcpass={{rpcPass}}',
    '--lnd.bitcoind.zmqpubrawblock=tcp://{{backendName}}:28334',
    '--lnd.bitcoind.zmqpubrawtx=tcp://{{backendName}}:28335',
    '--taproot-assets.allow-public-uni-proof-courier',
    '--taproot-assets.universe.public-access=rw',
    '--taproot-assets.universe.sync-all-assets',
    '--taproot-assets.allow-public-stats',
    '--taproot-assets.proofcourieraddr=universerpc://{{proofCourier}}:8443',
    '--taproot-assets.universerpccourier.skipinitdelay',
    '--taproot-assets.universerpccourier.backoffresetwait=1s',
    '--taproot-assets.universerpccourier.numtries=5',
    '--taproot-assets.universerpccourier.initialbackoff=300ms',
    '--taproot-assets.universerpccourier.maxbackoff=600ms',
    '--taproot-assets.experimental.rfq.priceoracleaddress=use_mock_price_oracle_service_promise_to_not_use_on_mainnet',
    '--taproot-assets.experimental.rfq.mockoracleassetsperbtc=100000000',
    '--lnd.trickledelay=50',
    '--lnd.gossip.sub-batch-delay=5ms',
    '--lnd.caches.rpc-graph-cache-duration=100ms',
    '--lnd.default-remote-max-htlcs=483',
    '--lnd.dust-threshold=5000000',
    '--lnd.protocol.option-scid-alias',
    '--lnd.protocol.zero-conf',
    '--lnd.protocol.simple-taproot-chans',
    '--lnd.protocol.simple-taproot-overlay-chans',
    '--lnd.protocol.wumbo-channels ',
    '--lnd.accept-keysend',
    '--lnd.protocol.custom-message=17',
  ].join('\n  '),
};

const mockDetectPort = detectPort as jest.Mock;

describe('Network Utils', () => {
  describe('getInvoicePayload', () => {
    const localNode: LightningNode = {
      id: 1,
      networkId: 1,
      name: 'Local Node',
      type: 'lightning',
      version: 'v0.1.0',
      docker: {
        image: 'lightning-node-image',
        command: 'start-node',
      },
      implementation: 'LND',
      backendName: 'Bitcoin Core',
      ports: {
        grpc: 10009,
        rest: 8080,
      },
      status: Status.Started,
    };

    const remoteNode: LightningNode = {
      id: 2,
      networkId: 1,
      name: 'Remote Node',
      type: 'lightning',
      version: 'v0.1.0',
      status: Status.Started,
      docker: {
        image: 'lightning-node-image',
        command: 'start-node',
      },
      implementation: 'LND',
      backendName: 'Bitcoin Core',
      ports: {
        grpc: 10010,
        rest: 8081,
      },
    };

    it('should return correct payload when local balance is greater than remote balance', () => {
      const channel = {
        pending: false,
        uniqueId: 'channel1',
        channelPoint: 'point1',
        pubkey: 'pubkey1',
        capacity: '1000',
        localBalance: '1000',
        remoteBalance: '500',
        status: 'Open' as const,
        isPrivate: false,
      };
      const nextLocalBalance = 800;
      const payload = getInvoicePayload(channel, localNode, remoteNode, nextLocalBalance);

      expect(payload.source).toBe(localNode);
      expect(payload.target).toBe(remoteNode);
      expect(payload.amount).toBe(200);
    });

    it('should return correct payload when local balance is less than next local balance', () => {
      const channel = {
        pending: false,
        uniqueId: 'channel2',
        channelPoint: 'point2',
        pubkey: 'pubkey2',
        capacity: '1000',
        localBalance: '800',
        remoteBalance: '1000',
        status: 'Open' as const,
        isPrivate: false,
      };

      const nextLocalBalance = 1000;
      const payload = getInvoicePayload(channel, localNode, remoteNode, nextLocalBalance);

      expect(payload.source).toBe(remoteNode);
      expect(payload.target).toBe(localNode);
      expect(payload.amount).toBe(200);
    });
  });

  describe('getImageCommand', () => {
    it('should return the commands for managed images', () => {
      // create images with the commands set to their implementation
      const images = testManagedImages.map(i => ({ ...i, command: i.implementation }));
      const impls: NodeImplementation[] = ['LND', 'c-lightning', 'bitcoind'];
      impls.forEach(impl => {
        expect(getImageCommand(images, impl, defaultRepoState.images[impl].latest)).toBe(
          impl,
        );
      });
    });

    it('should thrown an error if the image was not found', () => {
      expect(() => getImageCommand(testManagedImages, 'LND', 'invalid')).toThrow();
    });
  });

  describe('getCustomImageCommand', () => {
    const customImage = (implementation: NodeImplementation, command: string) =>
      ({
        id: '1',
        name: 'My Custom Image',
        implementation,
        dockerImage: 'my-image:latest',
        command,
      } as CustomImage);

    it('should keep a user-edited command', () => {
      expect(getCustomImageCommand(customImage('LND', 'lnd --custom-flag'))).toBe(
        'lnd --custom-flag',
      );
    });

    const impls = Object.keys(previousDefaults) as (keyof typeof previousDefaults)[];

    it('should drop a saved copy of the current default command', () => {
      impls.forEach(impl => {
        expect(
          getCustomImageCommand(customImage(impl, dockerConfigs[impl].command)),
        ).toBe('');
      });
    });

    it('should drop a saved copy of the default from before the data dir flags', () => {
      impls.forEach(impl => {
        expect(previousDefaults[impl]).not.toBe(dockerConfigs[impl].command);
        expect(getCustomImageCommand(customImage(impl, previousDefaults[impl]))).toBe('');
      });
    });
  });

  describe('getOpenPortRange', () => {
    beforeEach(() => {
      let port = 10003;
      mockDetectPort.mockImplementation(() => Promise.resolve(port++));
    });

    it('should return valid open ports', async () => {
      const ports = await getOpenPortRange([10001, 10002, 10003]);
      expect(ports).toEqual([10003, 10004, 10005]);
    });
  });

  describe('getOpenPorts', () => {
    let network: Network;

    beforeEach(() => {
      network = createNetwork({
        id: 1,
        name: 'my-test',
        description: 'my-test-description',
        lndNodes: 2,
        clightningNodes: 1,
        eclairNodes: 1,
        bitcoindNodes: 1,
        tapdNodes: 0,
        litdNodes: 1,
        status: Status.Stopped,
        repoState: defaultRepoState,
        managedImages: testManagedImages,
        customImages: [],
        manualMineCount: 6,
      });
    });

    it('should update the ports for bitcoind', async () => {
      mockDetectPort.mockImplementation(port => Promise.resolve(port + 1));
      network.nodes.lightning = [];
      const restPort = network.nodes.bitcoin[0].ports.rpc;
      const p2pPort = network.nodes.bitcoin[0].ports.p2p;
      const zmqBlockPort = network.nodes.bitcoin[0].ports.zmqBlock;
      const zmqTxPort = network.nodes.bitcoin[0].ports.zmqTx;
      const zmqHashBlockPort = network.nodes.bitcoin[0].ports.zmqHashBlock;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.bitcoin[0].name].rpc).toBe(restPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].p2p).toBe(p2pPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].zmqBlock).toBe(zmqBlockPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].zmqTx).toBe(zmqTxPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].zmqHashBlock).toBe(
        zmqHashBlockPort + 1,
      );
    });

    it('should update the rest port for bitcoind', async () => {
      const portsInUse = [18443];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.lightning = [];
      const restPort = network.nodes.bitcoin[0].ports.rpc;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.bitcoin[0].name].rpc).toBe(restPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].zmqBlock).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqTx).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqHashBlock).toBeUndefined();
    });

    it('should update the p2p port for bitcoind', async () => {
      const portsInUse = [19444];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.lightning = [];
      const p2pPort = network.nodes.bitcoin[0].ports.p2p;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.bitcoin[0].name].p2p).toBe(p2pPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].zmqBlock).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqTx).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqHashBlock).toBeUndefined();
    });

    it('should update the zmq block port for bitcoind', async () => {
      const portsInUse = [28334];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.lightning = [];
      const zmqBlockPort = network.nodes.bitcoin[0].ports.zmqBlock;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.bitcoin[0].name].rest).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqBlock).toBe(zmqBlockPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].zmqTx).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqHashBlock).toBeUndefined();
    });

    it('should update the zmq tx port for bitcoind', async () => {
      const portsInUse = [29335];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.lightning = [];
      const zmqTxPort = network.nodes.bitcoin[0].ports.zmqTx;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.bitcoin[0].name].rest).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqBlock).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqTx).toBe(zmqTxPort + 1);
      expect(ports[network.nodes.bitcoin[0].name].zmqHashBlock).toBeUndefined();
    });

    it('should update the zmq hash block port for bitcoind', async () => {
      const portsInUse = [28534];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.lightning = [];
      const zmqHashBlockPort = network.nodes.bitcoin[0].ports.zmqHashBlock;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.bitcoin[0].name].rest).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqBlock).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqTx).toBeUndefined();
      expect(ports[network.nodes.bitcoin[0].name].zmqHashBlock).toBe(
        zmqHashBlockPort + 1,
      );
    });

    it('should update the grpc ports for lightning nodes', async () => {
      const portsInUse = [10001];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.lightning[0].name].grpc).toBe(10002);
      expect(ports[network.nodes.lightning[4].name].grpc).toBe(10005);
    });

    it("should not update zero'd grpc port for c-lightning nodes", async () => {
      const portsInUse = [8182, 10001];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      // set port to 0, mimicking an old c-lightning node
      (network.nodes.lightning[1] as CLightningNode).ports.grpc = 0;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.lightning[1].name].rest).toBe(8183);
      expect(ports[network.nodes.lightning[1].name].grpc).toBeUndefined();
    });

    it('should update the rest ports for lightning nodes', async () => {
      const portsInUse = [8081];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.lightning[0].name].rest).toBe(8082);
      expect(ports[network.nodes.lightning[4].name].rest).toBe(8085);
    });

    it('should update the p2p ports for lightning nodes', async () => {
      const portsInUse = [9735, 9836, 9937, 9737];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.lightning[0].name].p2p).toBe(9736);
      expect(ports[network.nodes.lightning[1].name].p2p).toBe(9837);
      expect(ports[network.nodes.lightning[2].name].p2p).toBe(9938);
      expect(ports[network.nodes.lightning[4].name].p2p).toBe(9739);
    });

    it('should update the p2p ports for litd nodes', async () => {
      const portsInUse = [9638];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.lightning[3].name].p2p).toBe(9639);
    });

    it('should update the web ports for litd nodes', async () => {
      const portsInUse = [8446];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.lightning[3].name].web).toBe(8447);
    });

    it('should not update ports if none are in use', async () => {
      const portsInUse: number[] = [];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      const ports = await getOpenPorts(network);
      expect(ports).toBeUndefined();
    });

    it('should update the grpc ports for TAP nodes', async () => {
      network = getNetwork(1, 'tap network', undefined, 3);
      const portsInUse = [12030];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      network.nodes.lightning = [];
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.tap[0].name].grpc).toBe(12029);
      expect(ports[network.nodes.tap[1].name].grpc).toBe(12031);
      expect(ports[network.nodes.tap[2].name].grpc).toBe(12032);
    });

    it('should update the rest ports for TAP nodes', async () => {
      network = getNetwork(1, 'tap network', undefined, 3);
      const portsInUse = [8290];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      network.nodes.lightning = [];
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      expect(ports[network.nodes.tap[0].name].rest).toBe(8289);
      expect(ports[network.nodes.tap[1].name].rest).toBe(8291);
      expect(ports[network.nodes.tap[2].name].rest).toBe(8292);
    });

    it('should not update TAP ports if none are in use', async () => {
      network = getNetwork(1, 'tap network', undefined, 3);
      const portsInUse: number[] = [];
      mockDetectPort.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      network.nodes.bitcoin = [];
      network.nodes.lightning = [];
      const ports = await getOpenPorts(network);
      expect(ports).toBeUndefined();
    });

    it('should not update ports for started nodes', async () => {
      mockDetectPort.mockImplementation(port => Promise.resolve(port + 1));
      network.nodes.lightning[0].status = Status.Started;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      // alice ports should not be changed
      expect(ports[network.nodes.lightning[0].name]).toBeUndefined();
      // bob ports should change
      const lnd2 = network.nodes.lightning[4] as LndNode;
      expect(ports[lnd2.name].grpc).toBe(lnd2.ports.grpc + 1);
      expect(ports[lnd2.name].rest).toBe(lnd2.ports.rest + 1);
    });

    it('should not update ports for locked nodes', async () => {
      mockDetectPort.mockImplementation(port => Promise.resolve(port + 1));
      network.nodes.lightning[0].status = Status.Locked;
      const ports = (await getOpenPorts(network)) as OpenPorts;
      expect(ports).toBeDefined();
      // a locked node is still holding its ports, so they should not be changed
      expect(ports[network.nodes.lightning[0].name]).toBeUndefined();
      // bob ports should change
      const lnd2 = network.nodes.lightning[4] as LndNode;
      expect(ports[lnd2.name].grpc).toBe(lnd2.ports.grpc + 1);
      expect(ports[lnd2.name].rest).toBe(lnd2.ports.rest + 1);
    });
  });

  describe('isNodeRunning', () => {
    it('should return true for Started and Locked', () => {
      expect(isNodeRunning(Status.Started)).toBe(true);
      expect(isNodeRunning(Status.Locked)).toBe(true);
    });

    it('should return false for all other statuses', () => {
      expect(isNodeRunning(Status.Stopped)).toBe(false);
      expect(isNodeRunning(Status.Starting)).toBe(false);
      expect(isNodeRunning(Status.Stopping)).toBe(false);
      expect(isNodeRunning(Status.Error)).toBe(false);
    });
  });

  describe('createNetworkNodes', () => {
    let network: Network;

    beforeEach(() => {
      network = getNetwork(1, 'tap network', undefined, 3);
    });

    it('should add a tap node to the network', async () => {
      const lnd = createLndNetworkNode(
        network,
        defaultRepoState.images.LND.latest,
        defaultRepoState.images.LND.compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.lightning.push(lnd);
      expect(network.nodes.lightning.length).toBe(4);
      const tap = createTapdNetworkNode(
        network,
        defaultRepoState.images.tapd.latest,
        defaultRepoState.images.tapd.compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.tap.push(tap);
      expect(network.nodes.tap.length).toBe(4);
    });

    it('should add a tap node linked to the exact minimum LND version', async () => {
      const lnd = createLndNetworkNode(
        network,
        '0.19.1-beta',
        defaultRepoState.images.LND.compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.lightning.push(lnd);
      expect(network.nodes.lightning.length).toBe(4);
      const tap = createTapdNetworkNode(
        network,
        defaultRepoState.images.tapd.latest,
        defaultRepoState.images.tapd.compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.tap.push(tap);
      expect(network.nodes.tap.length).toBe(4);
    });

    it('should fail to create a tap node without a compatible LND version', async () => {
      const btc = createBitcoindNetworkNode(
        network,
        '27.0',
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.bitcoin.push(btc);
      const lnd = createLndNetworkNode(
        network,
        '0.15.5-beta',
        defaultRepoState.images.LND.compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.lightning.push(lnd);
      expect(network.nodes.lightning.length).toBe(4);

      const { latest, compatibility } = defaultRepoState.images.tapd;
      const createNode = () =>
        createTapdNetworkNode(
          network,
          latest,
          compatibility,
          { image: '', command: '' },
          Status.Stopped,
        );
      const compatibleLnd = compatibility![latest];
      expect(() => createNode()).toThrowError(
        new Error(
          `This network does not contain a LND v${compatibleLnd} (or higher) node which is required for tapd v${latest}`,
        ),
      );
    });

    it('should fail to create a tap node with no LND nodes left', async () => {
      const cln = createCLightningNetworkNode(
        network,
        defaultRepoState.images['c-lightning'].latest,
        defaultRepoState.images['c-lightning'].compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.lightning.push(cln);

      const { latest, compatibility } = defaultRepoState.images.tapd;
      const createNode = () =>
        createTapdNetworkNode(
          network,
          latest,
          compatibility,
          { image: '', command: '' },
          Status.Stopped,
        );
      const compatibleLnd = compatibility![latest];
      expect(() => createNode()).toThrowError(
        new Error(
          `This network does not contain a LND v${compatibleLnd} (or higher) node which is required for tapd v${latest}`,
        ),
      );
    });
  });

  describe('createNetwork', () => {
    it('should ignore custom image commands saved from before the data dir flags', () => {
      const customImages: { image: CustomImage; count: number }[] = [
        {
          image: {
            id: '1',
            name: 'Custom bitcoind',
            implementation: 'bitcoind',
            dockerImage: 'my-bitcoind:latest',
            command: previousDefaults.bitcoind,
          },
          count: 1,
        },
        {
          image: {
            id: '2',
            name: 'Custom LND',
            implementation: 'LND',
            dockerImage: 'my-lnd:latest',
            command: previousDefaults.LND,
          },
          count: 1,
        },
      ];
      const network = createNetwork({
        id: 1,
        name: 'custom-network',
        description: '',
        lndNodes: 0,
        clightningNodes: 0,
        eclairNodes: 0,
        bitcoindNodes: 0,
        tapdNodes: 0,
        litdNodes: 0,
        repoState: defaultRepoState,
        managedImages: testManagedImages,
        customImages,
        manualMineCount: 6,
      });
      expect(network.nodes.bitcoin[0].docker.image).toBe('my-bitcoind:latest');
      expect(network.nodes.bitcoin[0].docker.command).toBe('');
      expect(network.nodes.lightning[0].docker.image).toBe('my-lnd:latest');
      expect(network.nodes.lightning[0].docker.command).toBe('');
    });
  });

  it('should give a custom c-lightning image the grpc flag of its own version', () => {
    const customImages = [
      {
        image: {
          id: '1',
          name: 'Custom CLN',
          implementation: 'c-lightning' as NodeImplementation,
          dockerImage: 'my-cln:latest',
          command: dockerConfigs['c-lightning'].command,
        },
        count: 1,
      },
    ];
    const network = createNetwork({
      id: 1,
      name: 'custom-cln',
      description: '',
      lndNodes: 0,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      repoState: defaultRepoState,
      managedImages: testManagedImages,
      customImages,
      manualMineCount: 6,
    });
    const cln = network.nodes.lightning[0] as CLightningNode;
    expect(cln.version).toBe(defaultRepoState.images['c-lightning'].latest);
    expect(cln.docker.command).toBe('');
    const compose = new ComposeFile(1);
    compose.addBitcoind(network.nodes.bitcoin[0]);
    compose.addClightning(cln, network.nodes.bitcoin[0]);
    const service = compose.content.services[cln.name];
    expect(service.command).toContain('--grpc-host=0.0.0.0');
  });

  describe('renameNode', () => {
    let network: Network;

    beforeEach(() => {
      network = createNetwork({
        id: 1,
        name: 'my-test',
        description: 'my-test-description',
        lndNodes: 2,
        clightningNodes: 1,
        eclairNodes: 1,
        bitcoindNodes: 1,
        tapdNodes: 0,
        litdNodes: 1,
        status: Status.Stopped,
        repoState: defaultRepoState,
        managedImages: testManagedImages,
        customImages: [],
        manualMineCount: 6,
      });
    });

    it('should rename a lightning LND node', async () => {
      const node = network.nodes.lightning.find(
        n => n.implementation === 'LND',
      ) as LndNode;
      const newName = 'new-lnd-node-name';
      const updatedNode = await renameNode(network, node, newName);
      expect(updatedNode).toBeDefined();
      expect(updatedNode.name).toBe(newName);
      expect((updatedNode as LndNode).paths).toStrictEqual(
        getLndFilePaths(newName, network),
      );
    });

    it('should rename a lightning c-lightning node', async () => {
      const node = network.nodes.lightning.find(
        n => n.implementation === 'c-lightning',
      ) as CLightningNode;
      const newName = 'new-clightning-node-name';
      const updatedNode = await renameNode(network, node, newName);
      expect(updatedNode).toBeDefined();
      expect(updatedNode.name).toBe(newName);
      const supportsGrpc = (updatedNode as CLightningNode).ports.grpc !== 0;
      expect((updatedNode as CLightningNode).paths).toStrictEqual(
        getCLightningFilePaths(newName, supportsGrpc, network),
      );
    });

    it('should rename an Eclair node', async () => {
      const node = network.nodes.lightning.find(
        n => n.implementation === 'eclair',
      ) as EclairNode;
      expect(node).toBeDefined();
      const newName = 'new-eclair-node-name';
      const updatedNode = await renameNode(network, node, newName);
      expect(updatedNode).toBeDefined();
      expect(updatedNode.name).toBe(newName);
    });

    it('should rename a litd node', async () => {
      const node = network.nodes.lightning.find(
        n => n.implementation === 'litd',
      ) as LitdNode;
      expect(node).toBeDefined();
      const newName = 'new-litd-node-name';
      const updatedNode = await renameNode(network, node, newName);
      expect(updatedNode).toBeDefined();
      expect(updatedNode.name).toBe(newName);
    });

    it('should rename a bitcoin node', async () => {
      const node = network.nodes.bitcoin[0] as BitcoinNode;
      const newName = 'new-bitcoin-node-name';
      const updatedNode = await renameNode(network, node, newName);
      expect(updatedNode).toBeDefined();
      expect(updatedNode.name).toBe(newName);
    });

    it('should rename a tap node', async () => {
      const lnd = createLndNetworkNode(
        network,
        defaultRepoState.images.LND.latest,
        defaultRepoState.images.LND.compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.lightning.push(lnd);
      expect(network.nodes.lightning.length).toBe(6);
      const tap = createTapdNetworkNode(
        network,
        defaultRepoState.images.tapd.latest,
        defaultRepoState.images.tapd.compatibility,
        { image: '', command: '' },
        Status.Stopped,
      );
      network.nodes.tap.push(tap);
      expect(network.nodes.tap.length).toBe(1);

      const node = network.nodes.tap[0] as TapdNode;
      expect(node).toBeDefined();
      const newName = 'new-tap-node-name';

      const updatedNode = await renameNode(network, node, newName);
      expect(updatedNode).toBeDefined();
      expect(updatedNode.name).toBe(newName);
      expect((updatedNode as TapdNode).paths).toStrictEqual(
        getTapdFilePaths(newName, network),
      );
    });

    it('should throw an error for invalid node type', async () => {
      const invalidNode: any = { type: 'invalid', id: '123' };
      await expect(renameNode(network, invalidNode, 'new-name')).rejects.toThrow(
        'Invalid node type',
      );
    });

    it('should throw an error if node is not found', async () => {
      const nonExistentNode: any = { type: 'bitcoin', id: 'non-existent' };
      await expect(renameNode(network, nonExistentNode, 'new-name')).rejects.toThrow();
    });
  });

  describe('mapToTapd', () => {
    let network: Network;
    let litd: LitdNode;

    beforeEach(() => {
      network = getNetwork();
      litd = createLitdNetworkNode(
        network,
        defaultRepoState.images.litd.latest,
        defaultRepoState.images.litd.compatibility,
        testNodeDocker,
      );
    });

    it('should map a litd node to a tapd node', () => {
      const tapd = mapToTapd(litd);
      expect(tapd).toBeDefined();
      expect(tapd.id).toBe(litd.id);
      expect(tapd.name).toBe(litd.name);
      expect(tapd.type).toBe('tap');
      expect(tapd.implementation).toBe('litd');
      expect(tapd.ports.grpc).toBe(litd.ports.web);
      expect(tapd.ports.rest).toBe(litd.ports.rest);
    });

    it('should throw an error if the node is not a litd node', () => {
      const lnd = createLndNetworkNode(
        network,
        defaultRepoState.images.LND.latest,
        defaultRepoState.images.LND.compatibility,
        testNodeDocker,
      );
      expect(() => mapToTapd(lnd)).toThrow(`Node "${lnd.name}" is not a litd node`);
    });
  });
});
