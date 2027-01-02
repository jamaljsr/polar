import { ipcRenderer, remote, SaveDialogOptions } from 'electron';
import { info } from 'electron-log';
import { push } from 'connected-react-router';
import { Action, action, Computed, computed, Thunk, thunk } from 'easy-peasy';
import {
  AnyNode,
  BitcoinNode,
  CLightningNode,
  CommonNode,
  LightningNode,
  LitdNode,
  LndNode,
  NodeImplementation,
  Status,
  TapdNode,
  TapNode,
} from 'shared/types';
import { AutoMineMode, CustomImage, Network, Simulation, StoreInjections } from 'types';
import { AbortWaitError, delay, waitFor } from 'utils/async';
import { initChartFromNetwork } from 'utils/chart';
import { nodePath } from 'utils/config';
import {
  APP_VERSION,
  DOCKER_REPO,
  FORCE_CLOSE_WAIT_TIMEOUT,
  SEED_RESTORE_RECOVERY_WINDOW,
} from 'utils/constants';
import { readBuffer, rm } from 'utils/files';
import {
  createBitcoindNetworkNode,
  createCLightningNetworkNode,
  createEclairNetworkNode,
  createLitdNetworkNode,
  createLndNetworkNode,
  createNetwork,
  createTapdNetworkNode,
  filterCompatibleBackends,
  getCustomImageCommand,
  getMissingImages,
  getOpenPorts,
  importNetworkFromZip,
  OpenPorts,
  renameNode,
  zipNetwork,
} from 'utils/network';
import { prefixTranslation } from 'utils/translate';
import { NETWORK_VIEW } from 'components/routing';
import { RootModel } from './';

const { l } = prefixTranslation('store.models.network');

const unlockPollers: { [key: string]: NodeJS.Timeout } = {};
const resumingNodes = new Set<string>();

const nodeOperationQueues: Record<number, Promise<unknown>> = {};

const withNodeOperationLock = <T>(
  networkId: number,
  operation: () => Promise<T>,
): Promise<T> => {
  const previous = nodeOperationQueues[networkId] ?? Promise.resolve();
  const chained = previous.catch(() => undefined).then(operation);
  const tracked = chained
    .catch(() => undefined)
    .finally(() => {
      if (nodeOperationQueues[networkId] === tracked) {
        delete nodeOperationQueues[networkId];
      }
    });

  nodeOperationQueues[networkId] = tracked;
  return chained;
};

const pollerKey = (node: CommonNode) => `n${node.networkId}-${node.name}`;

const deriveNetworkStatus = (network: Network): Status => {
  const statuses = [
    ...network.nodes.bitcoin,
    ...network.nodes.lightning,
    ...network.nodes.tap,
  ].map(network => network.status);

  if (statuses.some(status => status === Status.Started || status === Status.Locked)) {
    return Status.Started;
  }

  if (statuses.some(status => status == Status.Starting)) {
    return Status.Starting;
  }

  if (statuses.some(status => status === Status.Stopping)) {
    return Status.Stopping;
  }

  if (statuses.some(status => status === Status.Error)) {
    return Status.Error;
  }

  return Status.Stopped;
};

interface AddNetworkArgs {
  name: string;
  description: string;
  lndNodes: number;
  clightningNodes: number;
  eclairNodes: number;
  bitcoindNodes: number;
  tapdNodes: number;
  litdNodes: number;
  customNodes: Record<string, number>;
  manualMineCount: number;
}

export interface AutoMinerModel {
  startTime: number;
  timer?: NodeJS.Timer;
  mining: boolean;
}

export interface NetworkModel {
  networks: Network[];
  networkById: Computed<NetworkModel, (id?: string | number) => Network>;
  setNetworks: Action<NetworkModel, Network[]>;
  updateNodePorts: Action<NetworkModel, { id: number; ports: OpenPorts }>;
  updateNodeCommand: Action<NetworkModel, { id: number; name: string; command: string }>;
  load: Thunk<NetworkModel, void, StoreInjections, RootModel, Promise<void>>;
  save: Thunk<NetworkModel, void, StoreInjections, RootModel, Promise<void>>;
  add: Action<NetworkModel, Network>;
  addNetwork: Thunk<
    NetworkModel,
    AddNetworkArgs,
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  addNode: Thunk<
    NetworkModel,
    {
      id: number;
      type: string;
      version: string;
      customId?: string;
    },
    StoreInjections,
    RootModel,
    Promise<AnyNode>
  >;
  updateAdvancedOptions: Thunk<
    NetworkModel,
    { node: CommonNode; command: string },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  getBackendNode: Thunk<
    NetworkModel,
    LightningNode,
    StoreInjections,
    RootModel,
    BitcoinNode | undefined
  >;
  removeLightningNode: Thunk<
    NetworkModel,
    { node: LightningNode },
    StoreInjections,
    RootModel
  >;
  removeTapNode: Thunk<NetworkModel, { node: TapNode }, StoreInjections, RootModel>;
  removeBitcoinNode: Thunk<
    NetworkModel,
    { node: BitcoinNode },
    StoreInjections,
    RootModel
  >;
  updateBackendNode: Thunk<
    NetworkModel,
    { id: number; lnName: string; backendName: string },
    StoreInjections,
    RootModel
  >;
  updateTapBackendNode: Thunk<
    NetworkModel,
    { id: number; tapName: string; lndName: string },
    StoreInjections,
    RootModel
  >;
  setStatus: Action<
    NetworkModel,
    {
      id: number;
      status: Status;
      only?: string;
      all?: boolean;
      error?: Error;
      sim?: boolean;
    }
  >;
  start: Thunk<NetworkModel, number, StoreInjections, RootModel, Promise<void>>;
  stop: Thunk<NetworkModel, number, StoreInjections, RootModel, Promise<void>>;
  stopAll: Thunk<NetworkModel, void, StoreInjections, RootModel, Promise<void>>;
  toggle: Thunk<NetworkModel, number, StoreInjections, RootModel, Promise<void>>;
  toggleNode: Thunk<NetworkModel, CommonNode, StoreInjections, RootModel, Promise<void>>;
  monitorStartup: Thunk<
    NetworkModel,
    CommonNode[],
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  rename: Thunk<
    NetworkModel,
    { id: number; name: string; description: string },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  remove: Thunk<NetworkModel, number, StoreInjections, RootModel, Promise<void>>;
  renameNode: Thunk<
    NetworkModel,
    { node: AnyNode; newName: string },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  initNode: Thunk<
    NetworkModel,
    { node: LndNode; password: string },
    StoreInjections,
    RootModel,
    Promise<string[]>
  >;
  unlockNode: Thunk<
    NetworkModel,
    { node: LndNode; password: string },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  restoreNode: Thunk<
    NetworkModel,
    {
      node: LndNode;
      password: string;
      mnemonic: string[];
      backupFilePath?: string;
    },
    StoreInjections,
    RootModel,
    Promise<void>
  >;

  /**
   * If user didn't cancel the process, returns the destination of the generated Zip
   */
  exportNetwork: Thunk<
    NetworkModel,
    { id: number },
    StoreInjections,
    RootModel,
    Promise<string | undefined>
  >;
  /**
   * Given a file path to a zip archive, unpack and import the contained network
   */
  importNetwork: Thunk<
    NetworkModel,
    string,
    StoreInjections,
    RootModel,
    Promise<Network>
  >;

  /**
   * Auto Mining state and store actions
   */
  autoMiners: { [id: number]: AutoMinerModel };
  autoMine: Thunk<
    NetworkModel,
    { id: number; mode: AutoMineMode; networkLoading?: boolean },
    StoreInjections,
    RootModel
  >;
  setAutoMineMode: Action<NetworkModel, { id: number; mode: AutoMineMode }>;
  setMiningState: Action<NetworkModel, { id: number; mining: boolean }>;
  mineBlock: Thunk<NetworkModel, { id: number }, StoreInjections, RootModel>;
  setManualMineCount: Action<NetworkModel, { id: number; count: number }>;
  updateManualMineCount: Thunk<
    NetworkModel,
    { id: number; count: number },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  startSimulation: Thunk<
    NetworkModel,
    { id: number },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  stopSimulation: Thunk<
    NetworkModel,
    { id: number },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  addSimulation: Thunk<
    NetworkModel,
    { simulation: Simulation; networkId: number },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
  removeSimulation: Thunk<
    NetworkModel,
    { id: number; networkId: number },
    StoreInjections,
    RootModel,
    Promise<void>
  >;
}

const networkModel: NetworkModel = {
  // state properties
  networks: [],
  autoMiners: {},
  // computed properties/functions
  networkById: computed(state => (id?: string | number) => {
    const networkId = typeof id === 'number' ? id : parseInt(id || '');
    const network = state.networks.find(n => n.id === networkId);
    if (!network) {
      throw new Error(l('networkByIdErr', { networkId }));
    }
    return network;
  }),
  // reducer actions (mutations allowed thx to immer)
  setNetworks: action((state, networks) => {
    state.networks = networks;
  }),
  updateNodeCommand: action((state, { id, name, command }) => {
    const network = state.networks.find(n => n.id === id) as Network;
    const { lightning, bitcoin, tap } = network.nodes;
    const nodes: CommonNode[] = [...lightning, ...bitcoin, ...tap];
    nodes.filter(n => n.name === name).forEach(n => (n.docker.command = command));
  }),
  updateNodePorts: action((state, { id, ports }) => {
    const network = state.networks.find(n => n.id === id) as Network;
    network.nodes.bitcoin
      .filter(n => !!ports[n.name])
      .forEach(n => (n.ports = { ...n.ports, ...ports[n.name] }));
    network.nodes.lightning
      .filter(n => !!ports[n.name])
      .forEach(n => (n.ports = { ...n.ports, ...ports[n.name] }));
    network.nodes.tap
      .filter(n => !!ports[n.name])
      .forEach(n => (n.ports = { ...n.ports, ...ports[n.name] }));
  }),
  load: thunk(async (actions, payload, { injections, getStoreActions }) => {
    const { networks, charts } = await injections.dockerService.loadNetworks();
    if (networks && networks.length) {
      actions.setNetworks(networks);
    }
    getStoreActions().designer.setAllCharts(charts);
    networks.forEach(network => {
      actions.autoMine({
        id: network.id,
        mode: network.autoMineMode || AutoMineMode.AutoOff,
        networkLoading: true,
      });
    });
  }),
  save: thunk(async (actions, payload, { getState, injections, getStoreState }) => {
    const data = {
      version: APP_VERSION,
      networks: getState().networks,
      charts: getStoreState().designer.allCharts,
    };
    await injections.dockerService.saveNetworks(data);
  }),
  add: action((state, network) => {
    state.networks.push(network);
    info(`Added new network '${network.name}' to redux state`);
  }),
  addNetwork: thunk(
    async (
      actions,
      payload,
      { dispatch, getState, injections, getStoreState, getStoreActions },
    ) => {
      const { dockerRepoState, computedManagedImages, settings } = getStoreState().app;
      // convert the customNodes object into an array of custom images with counts
      const customImages: { image: CustomImage; count: number }[] = [];
      Object.entries(payload.customNodes)
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        .filter(([_, count]) => count > 0)
        .forEach(([id, count]) => {
          const image = settings.nodeImages.custom.find(i => i.id === id);
          if (image) customImages.push({ image, count });
        });
      const nextId = Math.max(0, ...getState().networks.map(n => n.id)) + 1;
      const network = createNetwork({
        id: nextId,
        name: payload.name,
        description: payload.description,
        lndNodes: payload.lndNodes,
        clightningNodes: payload.clightningNodes,
        eclairNodes: payload.eclairNodes,
        bitcoindNodes: payload.bitcoindNodes,
        tapdNodes: payload.tapdNodes,
        litdNodes: payload.litdNodes,
        repoState: dockerRepoState,
        managedImages: computedManagedImages,
        customImages,
        basePorts: settings.basePorts,
        manualMineCount: 6,
      });
      actions.add(network);
      const { networks } = getState();
      const newNetwork = networks[networks.length - 1];
      await injections.dockerService.saveComposeFile(newNetwork);
      const chart = initChartFromNetwork(newNetwork);
      getStoreActions().designer.setChart({ id: newNetwork.id, chart });
      getStoreActions().designer.setActiveId(newNetwork.id);
      await actions.save();

      await getStoreActions().app.updateSettings({
        newNodeCounts: {
          LND: payload.lndNodes,
          'c-lightning': payload.clightningNodes,
          eclair: payload.eclairNodes,
          bitcoind: payload.bitcoindNodes,
          tapd: payload.tapdNodes,
          litd: payload.litdNodes,
          btcd: 0,
        },
      });

      dispatch(push(NETWORK_VIEW(newNetwork.id)));
    },
  ),
  addNode: thunk(
    async (
      actions,
      { id, type, version, customId },
      { getState, getStoreState, injections },
    ) => {
      const { dockerRepoState, settings } = getStoreState().app;
      const networks = getState().networks;
      const network = networks.find(n => n.id === id);
      if (!network) throw new Error(l('networkByIdErr', { networkId: id }));
      let node: AnyNode;
      // lookup custom image and startup command
      const docker = { image: '', command: '' };
      if (customId) {
        const customNode = settings.nodeImages.custom.find(n => n.id === customId);
        if (customNode) {
          docker.image = customNode.dockerImage;
          docker.command = getCustomImageCommand(customNode);
        }
      } else {
        const nodeImage = settings.nodeImages.managed.find(
          i => i.implementation === (type as NodeImplementation) && i.version === version,
        );
        docker.command = nodeImage ? nodeImage.command : '';
      }
      switch (type) {
        case 'LND':
          node = createLndNetworkNode(
            network,
            version,
            dockerRepoState.images.LND.compatibility,
            docker,
            undefined,
            settings.basePorts.LND,
          );
          network.nodes.lightning.push(node);
          break;
        case 'c-lightning':
          node = createCLightningNetworkNode(
            network,
            version,
            dockerRepoState.images['c-lightning'].compatibility,
            docker,
            undefined,
            settings.basePorts['c-lightning'],
          );
          network.nodes.lightning.push(node);
          break;
        case 'eclair':
          node = createEclairNetworkNode(
            network,
            version,
            dockerRepoState.images.eclair.compatibility,
            docker,
            undefined,
            settings.basePorts.eclair,
          );
          network.nodes.lightning.push(node);
          break;
        case 'litd':
          node = createLitdNetworkNode(
            network,
            version,
            dockerRepoState.images.litd.compatibility,
            docker,
          );
          network.nodes.lightning.push(node);
          break;
        case 'bitcoind':
          node = createBitcoindNetworkNode(
            network,
            version,
            docker,
            undefined,
            settings.basePorts.bitcoind,
          );
          network.nodes.bitcoin.push(node);
          break;
        case 'tapd':
          node = createTapdNetworkNode(
            network,
            version,
            dockerRepoState.images.tapd.compatibility,
            docker,
            undefined,
            settings.basePorts.tapd,
          );
          network.nodes.tap.push(node);
          break;
        default:
          throw new Error(`Cannot add unknown node type '${type}' to the network`);
      }
      actions.setNetworks([...networks]);
      await actions.save();
      await injections.dockerService.saveComposeFile(network);
      return node;
    },
  ),
  updateAdvancedOptions: thunk(
    async (actions, { node, command }, { getState, injections }) => {
      const networks = getState().networks;
      let network = networks.find(n => n.id === node.networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId: node.networkId }));
      actions.updateNodeCommand({ id: node.networkId, name: node.name, command });
      await actions.save();
      network = getState().networks.find(n => n.id === node.networkId) as Network;
      await injections.dockerService.saveComposeFile(network);
    },
  ),
  getBackendNode: thunk((actions, lnNode, { getState }) => {
    const networks = getState().networks;
    const network = networks.find(n => n.id === lnNode.networkId);
    if (!network) throw new Error(l('networkByIdErr', { networkId: lnNode.networkId }));
    return network.nodes.bitcoin.find(n => n.name === lnNode.backendName);
  }),
  removeLightningNode: thunk(
    async (actions, { node }, { getState, injections, getStoreActions }) => {
      const networks = getState().networks;
      const network = networks.find(n => n.id === node.networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId: node.networkId }));
      // don't allow removing an LND node if it has a tapd node connected to it
      if (node.implementation === 'LND') {
        const tapdNodes = network.nodes.tap.filter(
          n => n.implementation === 'tapd' && (n as TapdNode).lndName === node.name,
        );
        if (tapdNodes.length) {
          throw new Error(l('removeTapdErr', { lnName: node.name }));
        }
      }

      // Don't allow removing a lightning node if it has a simulation.
      if (network.simulation) {
        const { activity } = network.simulation;
        const activityNode = activity.find(
          a => a.source === node.name || a.destination === node.name,
        );
        if (activityNode) {
          throw new Error(l('removeSimulationErr', { lnName: node.name }));
        }
      }

      // remove the node from the network
      network.nodes.lightning = network.nodes.lightning.filter(n => n !== node);
      // remove the node's data from the lightning redux state
      getStoreActions().lightning.removeNode(node.name);
      // remove the node rom the running docker network
      if (network.status === Status.Started) {
        await injections.dockerService.removeNode(network, node);
      }
      await injections.dockerService.saveComposeFile(network);
      // clear cached RPC data
      if (node.implementation === 'LND') getStoreActions().app.clearAppCache();
      // remove the node from the chart's redux state
      getStoreActions().designer.removeNode(node.name);
      if (node.implementation === 'litd') {
        // remove the litd node from the litd redux state
        getStoreActions().lit.removeNode(node.name);
      }
      // update the network in the redux state and save to disk
      actions.setNetworks([...networks]);
      await actions.save();
      // delete the docker volume data from disk
      await rm(nodePath(network, node.implementation, node.name));
      // on Windows, CLN nodes also have a named Docker volume to clean up
      if (node.implementation === 'c-lightning') {
        await injections.dockerService.removeCLNVolume(node as CLightningNode);
      }
      // sync the chart
      await getStoreActions().designer.syncChart(network);
    },
  ),
  removeTapNode: thunk(
    async (actions, { node }, { getState, injections, getStoreActions }) => {
      const networks = getState().networks;
      const network = networks.find(n => n.id === node.networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId: node.networkId }));
      // remove the node from the network
      network.nodes.tap = network.nodes.tap.filter(n => n !== node);
      // remove the node's data from the lightning redux state
      getStoreActions().tap.removeNode(node.name);
      // remove the node rom the running docker network
      if (network.status === Status.Started) {
        await injections.dockerService.removeNode(network, node);
      }
      await injections.dockerService.saveComposeFile(network);
      // clear cached RPC data
      getStoreActions().app.clearAppCache();
      // remove the node from the chart's redux state
      getStoreActions().designer.removeNode(node.name);
      // update the network in the redux state and save to disk
      actions.setNetworks([...networks]);
      await actions.save();
      // delete the docker volume data from disk
      await rm(nodePath(network, node.implementation, node.name));
      // sync the chart
      await getStoreActions().designer.syncChart(network);
    },
  ),
  removeBitcoinNode: thunk(
    async (
      actions,
      { node },
      { getState, injections, getStoreState, getStoreActions },
    ) => {
      const networks = getState().networks;
      const network = networks.find(n => n.id === node.networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId: node.networkId }));
      const { dockerRepoState } = getStoreState().app;
      const { dockerService, lightningFactory } = injections;
      const { bitcoin: bitcoinActions, designer } = getStoreActions();
      const { bitcoin, lightning } = network.nodes;

      if (bitcoin.length === 1) throw new Error(l('removeLastErr'));
      const index = bitcoin.indexOf(node);
      const remaining = bitcoin.filter(n => n !== node);
      // update LN nodes to use a different backend. Use the first bitcoin node unless
      // it is the one being removed
      lightning
        .filter(n => n.backendName === node.name)
        .forEach(n => {
          try {
            const backends = filterCompatibleBackends(
              n.implementation,
              n.version,
              dockerRepoState.images[n.implementation].compatibility,
              remaining,
            );
            n.backendName = backends[0].name;
          } catch (error: any) {
            throw new Error(l('removeCompatErr', { lnName: n.name }));
          }
        });

      // bitcoin nodes are peered with the nodes immediately before and after. if the
      // node being removed is in between two nodes, then connect those two nodes
      // together. Otherwise, the network will be operating on two different chains
      if (index > 0 && index < bitcoin.length - 1) {
        // make prev & next nodes peers
        const [prev, curr, next] = bitcoin.slice(index - 1, index + 2);
        // remove curr and add next to prev peers
        prev.peers = [...prev.peers.filter(p => p !== curr.name), next.name];
        // remove curr and add prev to next peers
        next.peers = [prev.name, ...next.peers.filter(p => p !== curr.name)];
      }
      // remove the node from the network
      network.nodes.bitcoin = bitcoin.filter(n => n !== node);
      // remove the node's data from the bitcoind redux state
      bitcoinActions.removeNode(node);
      if (network.status === Status.Started) {
        // restart the whole network if it is running
        await actions.stop(network.id);
        await dockerService.saveComposeFile(network);
        await actions.start(network.id);
      } else {
        // save compose file if the network is not running
        await dockerService.saveComposeFile(network);
      }
      // update the network in the redux state and save to disk
      actions.setNetworks([...networks]);
      await actions.save();
      // delete the docker volume data from disk
      await rm(nodePath(network, node.implementation, node.name));
      if (network.status === Status.Started) {
        // wait for the LN nodes to come back online then update the chart
        await Promise.all(
          lightning.map(n =>
            lightningFactory
              .getService(n)
              .waitUntilOnline(n)
              .catch(error => {
                // a locked node will never come online on its own, but that
                // shouldn't stop the removed node from leaving the chart
                if (!(error instanceof AbortWaitError)) throw error;
                info(`Skipped waiting for '${n.name}'`, error.message);
              }),
          ),
        );
      }
      // remove the node from the chart's redux state
      designer.removeNode(node.name);
      await designer.syncChart(network);
    },
  ),
  updateBackendNode: thunk(
    async (
      actions,
      { id, lnName, backendName },
      { injections, getState, getStoreActions },
    ) => {
      const networks = getState().networks;
      const network = networks.find(n => n.id === id);
      if (!network) throw new Error(l('networkByIdErr', { networkId: id }));
      const lnNode = network.nodes.lightning.find(n => n.name === lnName);
      if (!lnNode) throw new Error(l('nodeByNameErr', { name: lnName }));
      const btcNode = network.nodes.bitcoin.find(n => n.name === backendName);
      if (!btcNode) throw new Error(l('nodeByNameErr', { name: backendName }));
      if (lnNode.backendName === backendName)
        throw new Error(l('connectedErr', { lnName, backendName }));

      if (network.status === Status.Started) {
        // stop the LN node container
        actions.setStatus({ id: network.id, status: Status.Stopping, only: lnName });
        await injections.dockerService.stopNode(network, lnNode);
        actions.setStatus({ id: network.id, status: Status.Stopped, only: lnName });
      }

      // update the backend
      lnNode.backendName = btcNode.name;
      // update the network in the redux state and save to disk
      actions.setNetworks([...networks]);
      await actions.save();
      // save the updated compose file
      await injections.dockerService.saveComposeFile(network);

      if (network.status === Status.Started) {
        // start the LN node container
        actions.setStatus({ id: network.id, status: Status.Starting, only: lnName });
        await injections.dockerService.startNode(network, lnNode);
        await actions.monitorStartup([
          ...network.nodes.lightning,
          ...network.nodes.bitcoin,
        ]);
      }

      // update the link in the chart
      getStoreActions().designer.updateBackendLink({ lnName, backendName });
    },
  ),
  updateTapBackendNode: thunk(
    async (
      actions,
      { id, tapName, lndName },
      { injections, getState, getStoreActions },
    ) => {
      const networks = getState().networks;
      const network = networks.find(n => n.id === id);
      if (!network) throw new Error(l('networkByIdErr', { networkId: id }));
      const lndNode = network.nodes.lightning.find(n => n.name === lndName);
      if (!lndNode) throw new Error(l('nodeByNameErr', { name: lndName }));
      const tapNode = network.nodes.tap.find(n => n.name === tapName) as TapdNode;
      if (!tapNode) throw new Error(l('nodeByNameErr', { name: tapName }));
      if (tapNode.lndName === lndName)
        throw new Error(l('connectedErr', { lnName: tapName, backendName: lndName }));

      tapNode.lndName = lndNode.name;
      // update the network in the redux state and save to disk
      actions.setNetworks([...networks]);
      await actions.save();
      // save the updated compose file
      await injections.dockerService.saveComposeFile(network);

      getStoreActions().designer.updateTapBackendLink({ tapName, lndName: lndName });
    },
  ),
  setStatus: action((state, { id, status, only, all = true, error, sim = false }) => {
    const network = state.networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { networkId: id }));

    if (sim && network.simulation) {
      network.simulation.status = status;
      network.simulation.errorMsg = error && error.message;
      return;
    }

    const setNodeStatus = (n: CommonNode) => {
      n.status = status;
      n.errorMsg = error && error.message;
    };

    if (only) {
      // only update a specific node's status
      network.nodes.lightning.filter(n => n.name === only).forEach(setNodeStatus);
      network.nodes.bitcoin.filter(n => n.name === only).forEach(setNodeStatus);
      network.nodes.tap.filter(n => n.name === only).forEach(setNodeStatus);
    } else if (all) {
      // update all node statuses
      network.status = status;
      network.nodes.bitcoin.forEach(setNodeStatus);
      network.nodes.lightning.forEach(setNodeStatus);
      network.nodes.tap.forEach(setNodeStatus);
    } else {
      // if no specific node name provided, just update the network status
      network.status = status;
    }
  }),
  start: thunk(
    async (
      actions,
      networkId,
      { getState, injections, getStoreState, getStoreActions },
    ) => {
      let network = getState().networks.find(n => n.id === networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId }));
      const { dockerImages } = getStoreState().app;
      // make sure all non-Polar images are available
      const missingImages = getMissingImages(network, dockerImages).filter(
        i => !i.startsWith(DOCKER_REPO),
      );
      if (missingImages.length) {
        throw new Error(`${l('missingImages')}: ${missingImages.join(', ')}`);
      }
      const { id } = network;
      actions.setStatus({ id: id, status: Status.Starting });
      try {
        // make sure the node ports are available
        const ports = await getOpenPorts(network);
        if (ports) {
          // at least one port was updated. save the network & composeFile
          actions.updateNodePorts({ id, ports });
          // re-fetch the network with the updated ports
          network = getState().networks.find(n => n.id === networkId) as Network;
          await actions.save();
          await injections.dockerService.saveComposeFile(network);
        }
        // start the docker containers
        await injections.dockerService.start(network);
        // update the list of docker images pulled since new images may be pulled
        await getStoreActions().app.getDockerImages();
        // set the status of only the network to Started
        actions.setStatus({ id, status: Status.Started, all: false });
        // wait for nodes to startup before updating their status
        await actions.monitorStartup([
          ...network.nodes.lightning,
          ...network.nodes.bitcoin,
          ...network.nodes.tap,
        ]);
      } catch (e: any) {
        actions.setStatus({ id, status: Status.Error });
        info(`unable to start network '${network.name}'`, e.message);
        throw e;
      }
    },
  ),
  stop: thunk(async (actions, networkId, { getState, injections, getStoreActions }) => {
    const network = getState().networks.find(n => n.id === networkId);
    if (!network) throw new Error(l('networkByIdErr', { networkId }));
    actions.autoMine({ id: network.id, mode: AutoMineMode.AutoOff });
    actions.setStatus({ id: network.id, status: Status.Stopping });
    try {
      if (network.simulation) {
        await actions.removeSimulation({ id: -1, networkId: network.id });
      }
      await injections.dockerService.stop(network);
      actions.setStatus({ id: network.id, status: Status.Stopped });
      // Remove listeners from lightning nodes
      await getStoreActions().lightning.removeListeners(network);
      // clear cached RPC data
      getStoreActions().app.clearAppCache();
    } catch (e: any) {
      actions.setStatus({ id: network.id, status: Status.Error });
      info(`unable to stop network '${network.name}'`, e.message);
      throw e;
    }
  }),
  stopAll: thunk(async (actions, _, { getState }) => {
    const MAX_STOP_FAILURES = 2;
    const failures = new Map<number, number>();

    // try cleanup for networks that may still have containers; true = safe to exit
    const cleanup = async (): Promise<boolean> => {
      const pending = getState().networks.filter(
        n =>
          (n.status === Status.Started ||
            n.status === Status.Stopping ||
            n.status === Status.Locked ||
            n.status === Status.Error) &&
          (failures.get(n.id) ?? 0) < MAX_STOP_FAILURES,
      );
      if (pending.length === 0) return true;

      await Promise.all(
        pending.map(async network => {
          try {
            await actions.stop(network.id);
            failures.delete(network.id);
          } catch (e: any) {
            failures.set(network.id, (failures.get(network.id) ?? 0) + 1);
            info(`unable to stop network '${network.name}' during shutdown`, e.message);
          }
        }),
      );
      return false;
    };

    if (await cleanup()) {
      ipcRenderer.send('docker-shut-down');
      return;
    }

    let inFlight = false;
    const timer = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        if (await cleanup()) {
          clearInterval(timer);
          await actions.save();
          ipcRenderer.send('docker-shut-down');
        }
      } finally {
        inFlight = false;
      }
    }, 2000);
  }),
  toggle: thunk(async (actions, networkId, { getState }) => {
    const network = getState().networks.find(n => n.id === networkId);
    if (!network) throw new Error(l('networkByIdErr', { networkId }));
    if (network.status === Status.Stopped || network.status === Status.Error) {
      await actions.start(network.id);
    } else if (network.status === Status.Started || network.status === Status.Locked) {
      await actions.stop(network.id);
    }
    await actions.save();
  }),
  toggleNode: thunk(async (actions, node, { getState, injections, getStoreActions }) => {
    const { networkId } = node;
    const only = node.name;

    return withNodeOperationLock(networkId, async () => {
      let network = getState().networks.find(n => n.id === networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId }));

      // refresh settings (ports, etc.) inside the lock, but keep the caller's
      // status snapshot so queued requests don't flip to the opposite action
      const fresh = [
        ...network.nodes.bitcoin,
        ...network.nodes.lightning,
        ...network.nodes.tap,
      ].find(n => n.name === only)!;
      node = { ...fresh, status: node.status, errorMsg: node.errorMsg };

      const syncNetworkStatus = () => {
        const current = getState().networks.find(n => n.id === networkId) as Network;
        const status = deriveNetworkStatus(current);

        if (current.status !== status) {
          // set the right status for the targeted network
          actions.setStatus({ id: networkId, status, all: false });
        }
      };

      if (node.status === Status.Stopped || node.status === Status.Error) {
        // start the node container
        actions.setStatus({ id: network.id, status: Status.Starting, only });
        syncNetworkStatus();
        // make sure the node ports are available
        const ports = await getOpenPorts(network);

        try {
          if (ports) {
            // at least one port was updated. save the network & composeFile
            actions.updateNodePorts({ id: node.networkId, ports });
            // re-fetch the network with the updated ports
            network = getState().networks.find(n => n.id === networkId) as Network;
            // re-fetch the node so monitorStartup uses the updated ports, not the stale ones
            const updatedNode = [
              ...network.nodes.lightning,
              ...network.nodes.bitcoin,
              ...network.nodes.tap,
            ].find(n => n.name === node.name);
            if (updatedNode) node = updatedNode;
            await actions.save();
            await injections.dockerService.saveComposeFile(network);
          }

          await injections.dockerService.startNode(network, node);
        } catch (error: any) {
          actions.setStatus({ id: network.id, status: Status.Error, only, error });
          syncNetworkStatus();
          throw error;
        }

        const current = getState().networks.find(n => n.id === networkId);
        if (current?.status === Status.Starting) {
          actions.setStatus({ id: networkId, status: Status.Started, all: false });
        }
        actions.monitorStartup([node]);
      } else if (node.status === Status.Started || node.status === Status.Locked) {
        // stop the node container
        actions.setStatus({ id: network.id, status: Status.Stopping, only });
        syncNetworkStatus();
        try {
          await injections.dockerService.stopNode(network, node);
        } catch (error: any) {
          actions.setStatus({ id: network.id, status: Status.Error, only, error });
          syncNetworkStatus();
          throw error;
        }

        actions.setStatus({ id: network.id, status: Status.Stopped, only });

        const current = getState().networks.find(n => n.id === networkId) as Network;
        if (deriveNetworkStatus(current) === Status.Stopped) {
          try {
            if (current.simulation && current.simulation.status !== Status.Stopped) {
              await actions.stopSimulation({ id: networkId });
            }
            await injections.dockerService.stop(
              getState().networks.find(n => n.id === networkId) as Network,
            );
          } catch (error: any) {
            actions.setStatus({ id: networkId, status: Status.Error, all: false, error });
            throw error;
          }
        }
        syncNetworkStatus();
        // clear cached RPC data
        getStoreActions().app.clearAppCache();
      }

      await actions.save();
    });
  }),
  monitorStartup: thunk(
    async (actions, nodes, { injections, getStoreState, getStoreActions }) => {
      if (!nodes.length) return;
      const id = nodes[0].networkId;
      const network = getStoreState().network.networks.find(n => n.id === id);
      if (!network) throw new Error(l('networkByIdErr', { networkId: id }));

      const syncNetworkStatus = () => {
        const current = getStoreState().network.networks.find(n => n.id === id);
        if (!current) return;
        const status = deriveNetworkStatus(current);

        if (current.status !== status) {
          actions.setStatus({ id, status, all: false });
        }
      };

      // once a node is found to be Locked, keep polling its wallet state in the
      // background so the UI notices if it gets unlocked outside of Polar
      const pollForExternalUnlock = (ln: LndNode) => {
        const key = pollerKey(ln);
        clearInterval(unlockPollers[key]);
        const timer = setInterval(async () => {
          const net = getStoreState().network.networks.find(n => n.id === id);
          const current = net?.nodes.lightning.find(n => n.name === ln.name);
          if (!current || current.status !== Status.Locked) {
            clearInterval(timer);
            delete unlockPollers[key];
            return;
          }
          try {
            const state = await injections.lndService.getWalletState(current as LndNode);
            const latest = getStoreState()
              .network.networks.find(n => n.id === id)
              ?.nodes.lightning.find(n => n.name === ln.name);
            if (
              resumingNodes.has(key) ||
              unlockPollers[key] !== timer ||
              latest?.status !== Status.Locked
            ) {
              return;
            }
            if (state === 'RPC_ACTIVE' || state === 'SERVER_ACTIVE') {
              clearInterval(timer);
              delete unlockPollers[key];
              actions.monitorStartup([current]);
            }
          } catch {
            // node isn't reachable yet, keep polling until the timer above bails out
          }
        }, 3 * 1000);
        unlockPollers[key] = timer;
      };

      const lnNodesOnline: Promise<void>[] = [];
      const btcNodesOnline: Promise<void>[] = [];
      const tapNodesOnline: Promise<void>[] = [];
      for (const node of nodes) {
        // wait for lnd nodes to come online before updating their status
        if (node.type === 'lightning') {
          const ln = node as LightningNode;
          let promise: Promise<void>;
          if (ln.implementation !== 'litd') {
            // use .then() to continue execution while the promises are waiting to complete
            promise = injections.lightningFactory
              .getService(ln)
              .waitUntilOnline(ln)
              .then(async () => {
                actions.setStatus({ id, status: Status.Started, only: ln.name });
              })
              .catch(error => {
                if (error instanceof AbortWaitError && ln.implementation === 'LND') {
                  actions.setStatus({ id, status: Status.Locked, only: ln.name });
                  pollForExternalUnlock(ln as LndNode);
                } else {
                  actions.setStatus({ id, status: Status.Error, only: ln.name, error });
                }
              });
          } else {
            const litd = ln as LitdNode;
            promise = injections.litdService
              .waitUntilOnline(litd)
              .then(async () => {
                actions.setStatus({ id, status: Status.Started, only: ln.name });
              })
              .catch(error =>
                actions.setStatus({ id, status: Status.Error, only: ln.name, error }),
              );
          }
          lnNodesOnline.push(promise);
        } else if (node.type === 'bitcoin') {
          const btc = node as BitcoinNode;
          // wait for bitcoind nodes to come online before updating their status
          // use .then() to continue execution while the promises are waiting to complete
          const promise = injections.bitcoinFactory
            .getService(btc)
            .waitUntilOnline(btc)
            .then(async () => {
              // connect each bitcoin node to it's peers so tx & block propagation is fast
              await injections.bitcoinFactory.getService(btc).connectPeers(btc);
              // create a default wallet since it's not automatic on v0.21.0 and up
              await injections.bitcoinFactory.getService(btc).createDefaultWallet(btc);
              await getStoreActions().bitcoin.getInfo(btc);
              // Started is terminal status for waitForNodeStatus
              actions.setStatus({ id, status: Status.Started, only: btc.name });
            })
            .catch(error =>
              actions.setStatus({ id, status: Status.Error, only: btc.name, error }),
            );
          btcNodesOnline.push(promise);
        } else if (node.type === 'tap') {
          const tap = node as TapNode;
          const promise = injections.tapFactory
            .getService(tap)
            .waitUntilOnline(tap)
            .then(async () => {
              actions.setStatus({ id, status: Status.Started, only: tap.name });
            })
            .catch(error =>
              actions.setStatus({ id, status: Status.Error, only: tap.name, error }),
            );
          tapNodesOnline.push(promise);
        }
      }
      // after all bitcoin nodes are online, mine one block so that Eclair nodes will start
      if (btcNodesOnline.length) {
        const node = network.nodes.bitcoin[0];
        await Promise.all(btcNodesOnline)
          .then(async () => {
            await delay(2000);
            await getStoreActions().bitcoin.mine({ node, blocks: 1 });
          })
          .catch(e => info('Failed to mine a block after network startup', e));
      }
      // after all LN nodes are online, connect each of them to each other. This helps
      // ensure that each node is aware of the entire graph and can route payments properly
      if (lnNodesOnline.length) {
        await Promise.all(lnNodesOnline)
          .then(async () => {
            await getStoreActions().lightning.connectAllPeers(network);
            // Add listeners to lightning nodes
            await getStoreActions().lightning.addListeners(network);
          })
          .catch(e => info('Failed to connect all LN peers', e));
      }

      if (tapNodesOnline.length) {
        await Promise.all(tapNodesOnline);
      }

      syncNetworkStatus();
    },
  ),
  rename: thunk(async (actions, { id, name, description }, { getState }) => {
    if (!name) throw new Error(l('missingNetworkName', { name }));
    const { networks } = getState();
    const network = networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { networkId: id }));
    network.name = name;
    network.description = description;
    actions.setNetworks(networks);
    await actions.save();
  }),
  remove: thunk(async (actions, networkId, { getState, getStoreActions, injections }) => {
    const { networks } = getState();
    const network = networks.find(n => n.id === networkId);
    if (!network) throw new Error(l('networkByIdErr', { networkId }));
    const statuses = [
      network.status,
      ...network.nodes.lightning.map(n => n.status),
      ...network.nodes.bitcoin.map(n => n.status),
    ];
    if (statuses.find(n => n !== Status.Stopped)) {
      await actions.stop(networkId);
    }

    const { autoMiners } = getState();
    const miner = autoMiners[networkId];
    if (miner?.timer) {
      clearInterval(miner.timer);
    }

    delete autoMiners[networkId];
    // remove any named Docker volumes (CLN on Windows)
    for (const ln of network.nodes.lightning) {
      if (ln.implementation === 'c-lightning') {
        await injections.dockerService.removeCLNVolume(ln as CLightningNode);
      }
    }
    await rm(network.path);
    const newNetworks = networks.filter(n => n.id !== networkId);
    actions.setNetworks(newNetworks);
    getStoreActions().designer.removeChart(networkId);
    network.nodes.lightning.forEach(n => getStoreActions().lightning.removeNode(n.name));
    network.nodes.lightning
      .filter(n => n.implementation === 'litd')
      .forEach(n => getStoreActions().lit.removeNode(n.name));
    network.nodes.bitcoin.forEach(n => getStoreActions().bitcoin.removeNode(n));
    network.nodes.tap.forEach(n => getStoreActions().tap.removeNode(n.name));
    await actions.save();
    await getStoreActions().app.clearAppCache();
  }),
  exportNetwork: thunk(
    async (actions, { id }, { getState, getStoreState, injections }) => {
      const { networks } = getState();
      const network = networks.find(n => n.id === id);
      if (!network) throw new Error(l('networkByIdErr', { networkId: id }));
      // only export stopped networks
      if (![Status.Error, Status.Stopped].includes(network.status)) {
        throw new Error(l('exportBadStatus'));
      }
      const defaultName = network.name
        .replace(/\s/g, '-')
        .replace(/[^0-9a-zA-Z-._]/g, '');
      const options: SaveDialogOptions = {
        title: l('exportTitle', { name: network.name }),
        defaultPath: `${defaultName}.polar.zip`,
        properties: ['promptToCreate', 'createDirectory'],
      } as any; // types are broken, but 'properties' allow us to customize how the dialog performs
      const { filePath } = await remote.dialog.showSaveDialog(options);

      // user aborted dialog
      if (!filePath) {
        info('User aborted network export');
        return;
      }

      // on windows, CLN data is not visible on the host. Copy the data into
      // the host folder before zipping.
      for (const ln of network.nodes.lightning) {
        if (ln.implementation === 'c-lightning') {
          await injections.dockerService.copyVolumeToHost(ln as CLightningNode);
        }
      }

      info(`exporting network '${network.name}' to '${filePath}'`);
      const { activeChart } = getStoreState().designer;
      await zipNetwork(network, activeChart, filePath);
      info('exported network successfully');
      return filePath;
    },
  ),
  importNetwork: thunk(
    async (actions, path, { getStoreState, getStoreActions, injections }) => {
      const { networks } = getStoreState().network;
      const { add, save } = getStoreActions().network;
      const { setChart } = getStoreActions().designer;

      // determine the next available id to use
      const nextId = Math.max(0, ...networks.map(n => n.id)) + 1;
      const [network, chart] = await importNetworkFromZip(path, nextId);

      // on windows, seed CLN named volumes from the imported data
      for (const ln of network.nodes.lightning) {
        if (ln.implementation === 'c-lightning') {
          await injections.dockerService.copyHostToVolume(ln as CLightningNode);
        }
      }

      add(network);
      setChart({ chart, id: network.id });
      await save();
      await injections.dockerService.saveComposeFile(network);

      info('imported', JSON.stringify({ network, chart }));
      return network;
    },
  ),
  setAutoMineMode: action((state, { id, mode }) => {
    const network = state.networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { id }));

    network.autoMineMode = mode;
  }),
  setMiningState: action((state, { id, mining }) => {
    const miner = state.autoMiners[id];
    if (!miner) return;
    miner.mining = mining;
  }),
  mineBlock: thunk(async (actions, { id }, { getStoreState, getStoreActions }) => {
    const { networks } = getStoreState().network;
    const network = networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { id }));

    const { bitcoin } = getStoreActions();
    const node = network.nodes.bitcoin[0];

    actions.setMiningState({ id, mining: true });

    try {
      await bitcoin.mine({ node, blocks: 1 });
    } catch (e) {
      // No error displayed to the user since this is could be a background running task
    }

    // the network may have been removed while the block was being mined
    const stillExists = getStoreState().network.networks.some(n => n.id === id);
    if (!stillExists) return;

    bitcoin.getInfo(node);
    actions.setMiningState({ id, mining: false });
  }),
  autoMine: thunk(async (actions, { id, mode, networkLoading }, { getState }) => {
    const { networks, autoMiners } = getState();
    const network = networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { id }));

    if (!autoMiners[id]) {
      autoMiners[id] = {
        mining: false,
        startTime: 0,
        timer: undefined,
      };
    }

    if (networkLoading || network.autoMineMode !== mode) {
      if (autoMiners[id].timer) {
        clearInterval(autoMiners[id].timer);
      }

      if (mode !== AutoMineMode.AutoOff) {
        autoMiners[id].startTime = Date.now();
        autoMiners[id].timer = setInterval(() => actions.mineBlock({ id }), 1000 * mode);
      } else {
        autoMiners[id].timer = undefined;
        autoMiners[id].startTime = 0;
      }

      actions.setAutoMineMode({ id, mode });

      // persist after updating the state so the saved network has the new mode
      await actions.save();
    }
  }),
  renameNode: thunk(
    async (actions, { node, newName }, { getState, injections, getStoreActions }) => {
      const wasStarted = node.status === Status.Started || node.status === Status.Locked;

      if (wasStarted) {
        await actions.stop(node.networkId);
      }
      const oldNodeName = node.name;

      const networks = getState().networks;
      const network = networks.find(n => n.id === node.networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId: node.networkId }));

      // rename the node's directory on disk
      await injections.dockerService.renameNodeDir(network, node, newName);

      // update the node's name in the network
      await renameNode(network, node, newName);
      // update the node's name in the chart
      getStoreActions().designer.renameNode({
        nodeId: oldNodeName,
        name: newName,
      });
      // remove the stored node data from the appropriate store
      switch (node.type) {
        case 'lightning':
          getStoreActions().lightning.removeNode(oldNodeName);
          break;
        case 'bitcoin':
          getStoreActions().bitcoin.removeNode(node);
          break;
        case 'tap':
          getStoreActions().tap.removeNode(oldNodeName);
          break;
      }

      // update the network in the store and save the changes to disk
      actions.setNetworks([...networks]);
      await actions.save();
      await injections.dockerService.saveComposeFile(network);

      // clear cached RPC data, specifically LND certs
      getStoreActions().app.clearAppCache();

      if (wasStarted) {
        // do not await this so the modal will close while the network is starting
        actions.start(node.networkId);
      }
    },
  ),
  initNode: thunk(async (actions, { node, password }, { injections }) => {
    const key = pollerKey(node);
    resumingNodes.add(key);
    try {
      const mnemonic = await injections.lndService.genSeed(node);
      await injections.lndService.initWallet(node, password, mnemonic);
      await actions.monitorStartup([node]);
      await actions.save();
      return mnemonic;
    } finally {
      resumingNodes.delete(key);
    }
  }),
  unlockNode: thunk(async (actions, { node, password }, { injections }) => {
    const key = pollerKey(node);
    resumingNodes.add(key);
    try {
      await injections.lndService.unlockWallet(node, password);
      await actions.monitorStartup([node]);
      await actions.save();
    } finally {
      resumingNodes.delete(key);
    }
  }),
  restoreNode: thunk(
    async (
      actions,
      { node, password, mnemonic, backupFilePath },
      { injections, getStoreState, getStoreActions },
    ) => {
      const key = pollerKey(node);
      resumingNodes.add(key);
      try {
        const channelBackup = backupFilePath
          ? await readBuffer(backupFilePath)
          : undefined;
        await injections.lndService.initWallet(node, password, mnemonic, {
          channelBackup,
          recoveryWindow: SEED_RESTORE_RECOVERY_WINDOW,
        });
        await actions.monitorStartup([node]);
        await actions.save();

        const network = getStoreState().network.networkById(node.networkId);
        // monitorStartup doesn't throw, so surface a node that failed to come online
        const restored = network.nodes.lightning.find(n => n.name === node.name);
        if (restored?.status !== Status.Started) {
          throw new Error(l('nodeNotStarted', { nodeName: node.name }));
        }
        if (!channelBackup) return;

        const backend = network.nodes.bitcoin.find(n => n.name === node.backendName);
        if (!backend || backend.status !== Status.Started) return;

        // peers force-close after data-loss-protection, so confirm in the background
        const confirmForceCloses = async () => {
          const btcApi = injections.bitcoinFactory.getService(backend);
          // closing txids are unknown until confirmed, so watch the funding outputs
          const points = await injections.lndService.getRecoveredChannelPoints(node);
          if (!points.length) {
            info(
              `No recovered channels found for '${node.name}', skipping force-close confirmation`,
            );
            return;
          }
          const countSpent = async () => {
            const spent = await Promise.all(
              points.map(cp => {
                const [txid, index] = cp.split(':');
                return btcApi.isOutputSpent(backend, txid, Number(index));
              }),
            );
            return spent.filter(Boolean).length;
          };
          try {
            // wait for every close so a single block confirms them all
            await waitFor(
              async () => {
                if ((await countSpent()) < points.length) {
                  throw new Error('waiting for force-close transactions');
                }
              },
              1000,
              FORCE_CLOSE_WAIT_TIMEOUT,
            );
          } catch {
            info(`Not all channels were force-closed for '${node.name}'`);
          }
          // mine even if some peers never closed, so the ones that did confirm
          if ((await countSpent()) > 0) {
            await getStoreActions().bitcoin.mine({ blocks: 1, node: backend });
          }
        };
        confirmForceCloses().catch(e =>
          info(`Failed to confirm force-closes for '${node.name}'`, e),
        );
      } finally {
        resumingNodes.delete(key);
      }
    },
  ),
  setManualMineCount: action((state, { id, count }) => {
    const network = state.networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { networkId: id }));
    network.manualMineCount = count;
  }),
  updateManualMineCount: thunk(async (actions, { id, count }, { getState }) => {
    const networks = getState().networks;
    const network = networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { networkId: id }));

    actions.setManualMineCount({ id, count });
    await actions.save();
  }),
  addSimulation: thunk(
    async (actions, { simulation, networkId }, { getState, injections }) => {
      const networks = getState().networks;
      const network = networks.find(n => n.id === networkId);
      if (!network) throw new Error(l('networkByIdErr', { networkId }));

      // add new simulation to the network, but if it already exists, update it
      // by adding the new activity to the existing simulation.
      if (network.simulation) {
        network.simulation.activity = [
          ...network.simulation.activity,
          ...simulation.activity,
        ];
      } else {
        network.simulation = simulation;
      }

      actions.setNetworks([...networks]);
      await actions.save();
      await injections.dockerService.saveComposeFile(network);
      info(`Added new simulation to the network`, simulation);
    },
  ),
  removeSimulation: thunk(
    async (actions, { id, networkId }, { getState, injections }) => {
      const networks = getState().networks;
      const network = networks.find(n => n.id === networkId);
      if (!network) {
        throw new Error(l('networkByIdErr', { networkId }));
      }

      if (!network.simulation) throw new Error('No simulation found');

      switch (id) {
        case -1:
          if (network.simulation?.status !== Status.Stopped) {
            actions.setStatus({
              id: networkId,
              status: Status.Stopping,
              sim: true,
              all: false,
            });
          }
          await injections.dockerService.removeSimulation(network);
          // remove the activity from the network.
          network.simulation = undefined;
          break;
        default:
          const activity = network.simulation.activity.filter(a => a.id !== id);
          network.simulation.activity = activity;
          break;
      }

      actions.setNetworks([...networks]);
      await actions.save();
      await injections.dockerService.saveComposeFile(network);
      info(`Removed simulation '${id}' from redux state`, network.simulation);
    },
  ),
  startSimulation: thunk(async (actions, { id }, { getState, injections }) => {
    const network = getState().networks.find(n => n.id === id);
    if (!network) throw new Error(l('networkByIdErr', { networkId: id }));

    const simulation = network.simulation;
    if (!simulation) {
      throw new Error('No simulation found');
    }
    const { activity } = simulation;

    await actions.save();
    await injections.dockerService.saveComposeFile(network);
    actions.setStatus({ id, status: Status.Starting, sim: true, all: false });
    try {
      const lightningNodes = network.nodes.lightning;

      for (const a of activity) {
        const { source, destination } = a;
        const sourceNode = lightningNodes.find(node => node.name === source);
        const destinationNode = lightningNodes.find(node => node.name === destination);
        if (!sourceNode || !destinationNode) {
          throw new Error('Source or destination node not found');
        }

        if (sourceNode.status != Status.Started)
          throw new Error(l('nodeNotStarted', { nodeName: source }));
        if (destinationNode.status != Status.Started)
          throw new Error(l('nodeNotStarted', { nodeName: destination }));
      }

      await injections.dockerService.saveComposeFile(network);
      await injections.dockerService.startSimulation(network);
      actions.setStatus({ id, status: Status.Started, sim: true, all: false });
      info(`Simulation started for network '${network.name}'`);
    } catch (e: any) {
      info(`unable to start simulation for network '${network.name}'`, e.message);
      actions.setStatus({ id, status: Status.Error, sim: true, error: e, all: false });
      throw e;
    }
  }),
  stopSimulation: thunk(async (actions, { id }, { getState, injections }) => {
    const network = getState().networks.find(n => n.id === id);
    if (!network) {
      throw new Error(l('networkByIdErr', { networkId: id }));
    }
    actions.setStatus({ id, status: Status.Stopping, sim: true, all: false });
    try {
      await injections.dockerService.stopSimulation(network);
      info(`Simulation stopped for network '${network.name}'`);
      actions.setStatus({ id, status: Status.Stopped, sim: true, all: false });
    } catch (e: any) {
      info(`unable to stop simulation for network '${network.name}'`, e.message);
      actions.setStatus({ id, status: Status.Error, sim: true, error: e, all: false });
      throw e;
    }
  }),
};

export default networkModel;
