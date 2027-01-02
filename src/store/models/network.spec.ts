import * as electron from 'electron';
import * as log from 'electron-log';
import { waitFor } from '@testing-library/react';
import detectPort from 'detect-port';
import { createStore } from 'easy-peasy';
import {
  CLightningNode,
  LndNode,
  NodeImplementation,
  Status,
  TapdNode,
} from 'shared/types';
import { AutoMineMode, CustomImage, Network } from 'types';
import * as asyncUtil from 'utils/async';
import { initChartFromNetwork } from 'utils/chart';
import {
  defaultRepoState,
  dockerConfigs,
  FORCE_CLOSE_WAIT_TIMEOUT,
  SEED_RESTORE_RECOVERY_WINDOW,
} from 'utils/constants';
import * as files from 'utils/files';
import {
  bitcoinServiceMock,
  getNetwork,
  injections,
  lightningServiceMock,
  litdServiceMock,
  lndServiceMock,
  tapServiceMock,
  testCustomImages,
  testRepoState,
} from 'utils/tests';
import appModel from './app';
import bitcoinModel from './bitcoin';
import designerModel from './designer';
import lightningModel from './lightning';
import litModel from './lit';
import networkModel from './network';
import tapModel from './tap';

jest.mock('utils/files', () => ({
  waitForFile: jest.fn(),
  rm: jest.fn(),
  readBuffer: jest.fn(),
}));
jest.mock('utils/async');
jest.mock('utils/network', () => ({
  ...jest.requireActual('utils/network'),
  zipNetwork: jest.fn().mockResolvedValue(undefined),
}));

const asyncUtilMock = asyncUtil as jest.Mocked<typeof asyncUtil>;
const filesMock = files as jest.Mocked<typeof files>;
const logMock = log as jest.Mocked<typeof log>;
const detectPortMock = detectPort as jest.Mock;
const electronMock = electron as jest.Mocked<typeof electron>;
const dockerServiceMock = injections.dockerService as jest.Mocked<
  typeof injections.dockerService
>;
const dialogMock = electron.remote.dialog as jest.Mocked<typeof electron.remote.dialog>;

describe('Network model', () => {
  const rootModel = {
    app: appModel,
    network: networkModel,
    lightning: lightningModel,
    bitcoin: bitcoinModel,
    designer: designerModel,
    tap: tapModel,
    lit: litModel,
  };
  // initialize store for type inference
  let store = createStore(rootModel, { injections });
  // helper to get the first network in the store
  const firstNetwork = () => store.getState().network.networks[0];

  // reusable args for adding a new network
  const addNetworkArgs = {
    name: 'test',
    description: 'test description',
    lndNodes: 2,
    clightningNodes: 1,
    eclairNodes: 1,
    bitcoindNodes: 1,
    tapdNodes: 0,
    litdNodes: 1,
    customNodes: {},
    manualMineCount: 6,
  };

  beforeEach(() => {
    // reset the store before each test run
    store = createStore(rootModel, { injections });
    // always return true immediately
    filesMock.waitForFile.mockResolvedValue();
    lightningServiceMock.waitUntilOnline.mockResolvedValue();
    bitcoinServiceMock.waitUntilOnline.mockResolvedValue();
    litdServiceMock.waitUntilOnline.mockResolvedValue();
  });

  it('should have a valid initial state', () => {
    expect(store.getState().network.networks).toEqual([]);
  });

  it('should load a list of networks', async () => {
    const mockNetworks = [getNetwork(1, 'test 1'), getNetwork(2, 'test 2')];
    const mockCharts = mockNetworks.map(initChartFromNetwork);
    const mockedLoad = injections.dockerService.loadNetworks as jest.Mock;
    mockedLoad.mockResolvedValue({ networks: mockNetworks, charts: mockCharts });
    await store.getActions().network.load();
    const [net1, net2] = store.getState().network.networks;
    expect(net1.name).toBe('test 1');
    expect(net2.name).toBe('test 2');
  });

  describe('Fetching', () => {
    it('should be able to fetch a node by id', () => {
      store.getActions().network.addNetwork(addNetworkArgs);
      const network = store.getState().network.networkById('1') as Network;
      expect(network).not.toBeNull();
      expect(network.id).toBe(1);
      expect(network.name).toBe('test');
      expect(network.description).toBe('test description');
    });

    it('should fail to fetch a node with invalid id', () => {
      store.getActions().network.addNetwork(addNetworkArgs);
      [99, '99', 'asdf', undefined, null as unknown as string].forEach(v => {
        expect(() => store.getState().network.networkById(v)).toThrow();
      });
    });
  });

  describe('Adding', () => {
    it('should add a new network', async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
      const { networks } = store.getState().network;
      expect(networks.length).toBe(1);
      expect(networks[0].name).toBe('test');
      expect(networks[0].description).toBe('test description');
    });

    it('should call the docker service when adding a new network', async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
      expect(store.getState().network.networks.length).toBe(1);
      expect(injections.dockerService.saveComposeFile).toHaveBeenCalledTimes(1);
    });

    it('should add a network with the correct lightning nodes', async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
      const { lightning } = firstNetwork().nodes;
      expect(lightning.length).toBe(5);
      lightning.forEach(node => {
        expect(node.type).toBe('lightning');
      });
    });

    it('should add a network with the correct bitcoind nodes', async () => {
      await store
        .getActions()
        .network.addNetwork({ ...addNetworkArgs, bitcoindNodes: 2 });
      const { networks } = store.getState().network;
      const { bitcoin } = networks[0].nodes;
      expect(bitcoin.length).toBe(2);
      bitcoin.forEach(node => {
        expect(node.type).toBe('bitcoin');
      });
    });

    it('should set all nodes to Stopped by default', async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
      const network = firstNetwork();
      const { bitcoin, lightning } = network.nodes;
      expect(network.status).toBe(Status.Stopped);
      bitcoin.forEach(node => expect(node.status).toBe(Status.Stopped));
      lightning.forEach(node => expect(node.status).toBe(Status.Stopped));
    });

    it('should be able to add multiple networks', async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
      await store.getActions().network.addNetwork({
        ...addNetworkArgs,
        name: 'test2',
        description: 'test2 description',
      });
      const { networks } = store.getState().network;
      expect(networks.length).toBe(2);
      expect(networks[0].name).toBe('test');
      expect(networks[0].description).toBe('test description');
      expect(networks[1].name).toBe('test2');
      expect(networks[1].description).toBe('test2 description');
    });

    it('should save the networks to disk', async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
      expect(injections.dockerService.saveComposeFile).toHaveBeenCalledTimes(1);
      expect(injections.dockerService.saveNetworks).toHaveBeenCalledTimes(1);
    });

    it('should add a network with custom nodes', async () => {
      const custom: CustomImage[] = [
        ...testCustomImages,
        {
          id: '012',
          name: 'Another Custom Image',
          implementation: 'bitcoind',
          dockerImage: 'my-bitcoind:latest',
          command: 'another-command',
        },
      ];
      const settings = {
        nodeImages: {
          managed: [],
          custom,
        },
      };
      store.getActions().app.setSettings(settings);
      const args = {
        ...addNetworkArgs,
        customNodes: {
          '123': 1, // LND
          '456': 1, // c-lightning
          '789': 1, // Eclair
          '012': 1, // bitcoind
          '999': 1, // invalid
        },
      };
      await store.getActions().network.addNetwork(args);
      const node = firstNetwork().nodes.lightning[0];
      expect(node.docker.image).toBe(custom[0].dockerImage);
      expect(node.docker.command).toBe(custom[0].command);
    });
  });

  describe('Adding a Node', () => {
    const lndLatest = defaultRepoState.images.LND.latest;
    const clnLatest = defaultRepoState.images['c-lightning'].latest;
    const eclairLatest = defaultRepoState.images.eclair.latest;

    beforeEach(async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
    });

    it('should add an LND node to an existing network', async () => {
      const payload = { id: firstNetwork().id, type: 'LND', version: lndLatest };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning).toHaveLength(6);
      expect(lightning[0].name).toBe('alice');
      expect(lightning[0].implementation).toBe('LND');
    });

    it('should add a c-lightning node to an existing network', async () => {
      const payload = {
        id: firstNetwork().id,
        type: 'c-lightning',
        version: clnLatest,
      };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning).toHaveLength(6);
      expect(lightning[1].name).toBe('bob');
      expect(lightning[1].implementation).toBe('c-lightning');
    });

    it('should add an Eclair node to an existing network', async () => {
      const payload = { id: firstNetwork().id, type: 'eclair', version: eclairLatest };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning).toHaveLength(6);
      expect(lightning[2].name).toBe('carol');
      expect(lightning[2].implementation).toBe('eclair');
    });

    it('should throw an error if the network id is invalid', async () => {
      const payload = { id: 999, type: 'LND', version: lndLatest };
      const { addNode } = store.getActions().network;
      await expect(addNode(payload)).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });

    it('should throw an error if the node type is invalid', async () => {
      const payload = { id: firstNetwork().id, type: 'abcd', version: lndLatest };
      const { addNode } = store.getActions().network;
      await expect(addNode(payload)).rejects.toThrow(
        "Cannot add unknown node type 'abcd' to the network",
      );
    });

    it('should add a LND custom node', async () => {
      const settings = {
        nodeImages: {
          managed: [],
          custom: testCustomImages,
        },
      };
      store.getActions().app.setSettings(settings);
      const payload = {
        id: firstNetwork().id,
        type: 'LND',
        version: lndLatest,
        customId: '123',
      };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning[5].docker.image).toBe(testCustomImages[0].dockerImage);
      expect(lightning[5].docker.command).toBe(testCustomImages[0].command);
    });

    it('should ignore a custom image command saved from before the data dir flags', async () => {
      // custom images created before the fix store the previous default command
      const previousDefault = dockerConfigs.LND.command.replace(
        '\n  --lnddir=/home/lnd/.lnd',
        '',
      );
      const settings = {
        nodeImages: {
          managed: [],
          custom: [{ ...testCustomImages[0], command: previousDefault }],
        },
      };
      store.getActions().app.setSettings(settings);
      const payload = {
        id: firstNetwork().id,
        type: 'LND',
        version: lndLatest,
        customId: '123',
      };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning[5].docker.image).toBe(testCustomImages[0].dockerImage);
      expect(lightning[5].docker.command).toBe('');
    });

    it('should add a c-lightning custom node', async () => {
      const settings = {
        nodeImages: {
          managed: [],
          custom: testCustomImages,
        },
      };
      store.getActions().app.setSettings(settings);
      const payload = {
        id: firstNetwork().id,
        type: 'c-lightning',
        version: clnLatest,
        customId: '456',
      };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning[5].docker.image).toBe(testCustomImages[1].dockerImage);
      expect(lightning[5].docker.command).toBe(testCustomImages[1].command);
    });

    it('should add a bitcoind custom node', async () => {
      const customBitcoind = {
        id: '789',
        name: 'Another Custom Image',
        implementation: 'bitcoind',
        dockerImage: 'my-bitcoind:latest',
        command: 'another-command',
      };
      const settings = {
        nodeImages: {
          managed: [],
          custom: [customBitcoind] as CustomImage[],
        },
      };
      store.getActions().app.setSettings(settings);
      const payload = {
        id: firstNetwork().id,
        type: 'bitcoind',
        version: defaultRepoState.images.bitcoind.latest,
        customId: '789',
      };
      store.getActions().network.addNode(payload);
      const { bitcoin } = firstNetwork().nodes;
      expect(bitcoin[1].docker.image).toBe(customBitcoind.dockerImage);
      expect(bitcoin[1].docker.command).toBe(customBitcoind.command);
    });

    it('should ignore an invalid custom node', async () => {
      const invalidId = '999';
      const settings = {
        nodeImages: {
          managed: [],
          custom: testCustomImages,
        },
      };
      store.getActions().app.setSettings(settings);
      const payload = {
        id: firstNetwork().id,
        type: 'LND',
        version: lndLatest,
        customId: invalidId,
      };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning[3].docker.image).toBe('');
      expect(lightning[3].docker.command).toBe('');
    });

    it('should add a managed node', async () => {
      const settings = {
        nodeImages: {
          managed: [
            {
              implementation: 'LND' as NodeImplementation,
              version: defaultRepoState.images.LND.latest,
              command: 'test-command',
            },
          ],
          custom: [],
        },
      };
      store.getActions().app.setSettings(settings);
      const payload = { id: firstNetwork().id, type: 'LND', version: lndLatest };
      store.getActions().network.addNode(payload);
      const { lightning } = firstNetwork().nodes;
      expect(lightning[5].docker.command).toBe('test-command');
    });
  });

  describe('Removing a Node', () => {
    beforeEach(async () => {
      await store.getActions().network.addNetwork({
        ...addNetworkArgs,
        bitcoindNodes: 2,
      });
      store.getActions().designer.setActiveId(1);
    });

    it('should remove a node from an existing network', async () => {
      const node = firstNetwork().nodes.lightning[0];
      await store.getActions().network.removeLightningNode({ node });
      const { lightning } = firstNetwork().nodes;
      expect(lightning).toHaveLength(4);
      expect(lightning[0].name).toBe('bob');
    });

    it('should remove a c-lightning node from an existing network', async () => {
      const node = firstNetwork().nodes.lightning[1];
      await store.getActions().network.removeLightningNode({ node });
      expect(firstNetwork().nodes.lightning).toHaveLength(4);
    });

    it('should remove a litd node from an existing network', async () => {
      const node = firstNetwork().nodes.lightning[3];
      await store.getActions().network.removeLightningNode({ node });
      expect(firstNetwork().nodes.lightning).toHaveLength(4);
    });

    it('should throw an error if the lightning node network id is invalid', async () => {
      const node = firstNetwork().nodes.lightning[0];
      node.networkId = 999;
      const { removeLightningNode } = store.getActions().network;
      await expect(removeLightningNode({ node })).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });

    it('should remove a bitcoin node from an existing network', async () => {
      const node = firstNetwork().nodes.bitcoin[0];
      await store.getActions().network.removeBitcoinNode({ node });
      expect(firstNetwork().nodes.bitcoin).toHaveLength(1);
    });

    it('should remove a bitcoin node from the chart when a LN node is locked', async () => {
      const { removeBitcoinNode, setStatus } = store.getActions().network;
      const { id } = firstNetwork();
      setStatus({ id, status: Status.Started });
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      const node = firstNetwork().nodes.bitcoin[0];
      await expect(removeBitcoinNode({ node })).resolves.not.toThrow();
      expect(firstNetwork().nodes.bitcoin).toHaveLength(1);
      const chart = store.getState().designer.allCharts[id];
      expect(chart.nodes[node.name]).toBeUndefined();
    });

    it('should throw if a LN node fails to restart for any other reason', async () => {
      const { removeBitcoinNode, setStatus } = store.getActions().network;
      const { id } = firstNetwork();
      setStatus({ id, status: Status.Started });
      lightningServiceMock.waitUntilOnline.mockRejectedValue(new Error('test-error'));
      const node = firstNetwork().nodes.bitcoin[0];
      await expect(removeBitcoinNode({ node })).rejects.toThrow('test-error');
    });

    it('should throw an error if the bitcoin node network id is invalid', async () => {
      const node = firstNetwork().nodes.bitcoin[0];
      node.networkId = 999;
      const { removeBitcoinNode } = store.getActions().network;
      await expect(removeBitcoinNode({ node })).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });

    it('should throw an error if only one bitcoin node is in the network', async () => {
      const { removeBitcoinNode } = store.getActions().network;
      await removeBitcoinNode({ node: firstNetwork().nodes.bitcoin[0] });
      const node = firstNetwork().nodes.bitcoin[0];
      await expect(removeBitcoinNode({ node })).rejects.toThrow(
        'Cannot remove the only bitcoin node',
      );
    });

    it('should throw an error if a LN node depends on the bitcoin node being removed', async () => {
      store.getActions().app.setRepoState(testRepoState);
      const { removeBitcoinNode, addNode } = store.getActions().network;
      const { id } = firstNetwork();
      // add old bitcoin and LN nodes
      await addNode({ id, type: 'bitcoind', version: '0.18.1' });
      await addNode({ id, type: 'LND', version: '0.7.1-beta' });
      // try to remove the old bitcoind version
      const node = firstNetwork().nodes.bitcoin[2];
      await expect(removeBitcoinNode({ node })).rejects.toThrow(
        'There are no other compatible backends for frank to connect to. You must remove the frank node first',
      );
    });

    it('should throw if the simulation is connected to a node', async () => {
      const { addSimulation, removeLightningNode } = store.getActions().network;
      const network = firstNetwork();
      const config = {
        networkId: network.id,
        simulation: {
          activity: [
            {
              id: 0,
              source: network.nodes.lightning[0].name,
              destination: network.nodes.lightning[1].name,
              intervalSecs: 10,
              amountMsat: 1000000,
            },
          ],
          status: Status.Started,
        },
      };
      await addSimulation(config);
      await expect(
        removeLightningNode({ node: network.nodes.lightning[0] }),
      ).rejects.toThrow('Cannot remove alice because it is connected to a simulation.');

      await expect(
        removeLightningNode({ node: network.nodes.lightning[1] }),
      ).rejects.toThrow('Cannot remove bob because it is connected to a simulation.');

      await removeLightningNode({ node: network.nodes.lightning[2] });

      expect(network.nodes.lightning).toHaveLength(4);
    });

    it('should update peers of surrounding bitcoin nodes', async () => {
      const { removeBitcoinNode, addNode } = store.getActions().network;
      const { id } = firstNetwork();
      const { latest } = defaultRepoState.images.bitcoind;
      await addNode({ id, type: 'bitcoind', version: latest });
      const node = firstNetwork().nodes.bitcoin[1];
      await removeBitcoinNode({ node });
      const { bitcoin } = firstNetwork().nodes;
      expect(bitcoin).toHaveLength(2);
      expect(bitcoin[0].peers).toEqual(['backend3']);
      expect(bitcoin[1].peers).toEqual(['backend1']);
    });
  });

  describe('Updating Backend', () => {
    beforeEach(async () => {
      await store.getActions().network.addNetwork({
        ...addNetworkArgs,
        bitcoindNodes: 2,
      });
      store.getActions().designer.setActiveId(1);
    });

    it('should update the backend node', async () => {
      const { updateBackendNode } = store.getActions().network;
      expect(firstNetwork().nodes.lightning[0].backendName).toBe('backend1');
      const { id } = firstNetwork();
      await updateBackendNode({ id, lnName: 'alice', backendName: 'backend2' });
      expect(firstNetwork().nodes.lightning[0].backendName).toBe('backend2');
    });

    it('should throw an error if the network id is not valid', async () => {
      const { updateBackendNode } = store.getActions().network;
      const args = { id: 999, lnName: 'alice', backendName: 'backend2' };
      await expect(updateBackendNode(args)).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });

    it('should throw an error if the LN node name is not valid', async () => {
      const { updateBackendNode } = store.getActions().network;
      const args = { id: firstNetwork().id, lnName: 'xxx', backendName: 'backend2' };
      await expect(updateBackendNode(args)).rejects.toThrow(
        "The node 'xxx' was not found.",
      );
    });

    it('should throw an error if the bitcoin node name is not valid', async () => {
      const { updateBackendNode } = store.getActions().network;
      const args = { id: firstNetwork().id, lnName: 'alice', backendName: 'xxx' };
      await expect(updateBackendNode(args)).rejects.toThrow(
        "The node 'xxx' was not found.",
      );
    });

    it('should throw an error if the backend node name is already set on the LN node', async () => {
      const { updateBackendNode } = store.getActions().network;
      const args = { id: firstNetwork().id, lnName: 'alice', backendName: 'backend1' };
      await expect(updateBackendNode(args)).rejects.toThrow(
        "The node 'alice' is already connected to 'backend1'",
      );
    });
  });

  describe('Starting', () => {
    beforeEach(async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
    });

    it('should start a network by id', async () => {
      const { start } = store.getActions().network;
      await start(firstNetwork().id);
      expect(firstNetwork().status).toBe(Status.Started);
    });

    it('should update all node statuses when a network is started', async () => {
      const { start } = store.getActions().network;
      await start(firstNetwork().id);
      const { bitcoin, lightning } = firstNetwork().nodes;
      bitcoin.forEach(node => expect(node.status).toBe(Status.Started));
      lightning.forEach(node => expect(node.status).toBe(Status.Started));
    });

    it('should fail to start a network with an invalid id', async () => {
      const { start } = store.getActions().network;
      await expect(start(10)).rejects.toThrow();
    });

    it('should update all node statuses when a network fails to start', async () => {
      const { start } = store.getActions().network;
      // mock dockerService.start to throw an error
      const mockDockerStart = injections.dockerService.start as jest.Mock;
      mockDockerStart.mockRejectedValueOnce(new Error('start failed'));
      // call start
      await expect(start(firstNetwork().id)).rejects.toThrow('start failed');
      // verify error statuses
      const network = firstNetwork();
      const { bitcoin, lightning } = network.nodes;
      expect(network.status).toBe(Status.Error);
      bitcoin.forEach(node => expect(node.status).toBe(Status.Error));
      lightning.forEach(node => expect(node.status).toBe(Status.Error));
    });

    it('should call the dockerService when starting a network', async () => {
      const { start } = store.getActions().network;
      const network = firstNetwork();
      await start(network.id);
      expect(injections.dockerService.start).toHaveBeenCalledWith(
        expect.objectContaining({ id: network.id }),
      );
    });

    it('should set lightning node status to error if the node startup fails', async () => {
      lightningServiceMock.waitUntilOnline.mockRejectedValue(new Error('test-error'));
      litdServiceMock.waitUntilOnline.mockRejectedValue(new Error('test-error'));
      const { start } = store.getActions().network;
      await start(firstNetwork().id);
      const { lightning } = firstNetwork().nodes;
      lightning.forEach(node => expect(node.status).toBe(Status.Error));
      lightning.forEach(node => expect(node.errorMsg).toBe('test-error'));
    });

    it('should set bitcoind node status to error if the node startup fails', async () => {
      bitcoinServiceMock.waitUntilOnline.mockRejectedValue(new Error('test-error'));
      const { start } = store.getActions().network;
      await start(firstNetwork().id);
      const { bitcoin } = firstNetwork().nodes;
      bitcoin.forEach(node => expect(node.status).toBe(Status.Error));
      bitcoin.forEach(node => expect(node.errorMsg).toBe('test-error'));
    });

    it('should mine a block on startup', async () => {
      bitcoinServiceMock.getBlockchainInfo.mockResolvedValue({ blocks: 0 } as any);
      const { start } = store.getActions().network;
      const network = firstNetwork();
      await start(network.id);
      const btcNode = {
        ...firstNetwork().nodes.bitcoin[0],
        status: Status.Starting,
      };
      expect(bitcoinServiceMock.mine).toHaveBeenCalledWith(1, btcNode);
    });

    it('should not throw when mining a block on startup fails', async () => {
      bitcoinServiceMock.mine.mockRejectedValue(new Error('test-error'));
      const { start } = store.getActions().network;
      const network = firstNetwork();
      await expect(start(network.id)).resolves.not.toThrow();
      const btcNode = {
        ...firstNetwork().nodes.bitcoin[0],
        status: Status.Starting,
      };
      expect(bitcoinServiceMock.mine).toHaveBeenCalledWith(1, btcNode);
    });

    it('should not save compose file and networks if all ports are available', async () => {
      detectPortMock.mockImplementation(port => Promise.resolve(port));
      (injections.dockerService.saveComposeFile as jest.Mock).mockReset();
      (injections.dockerService.saveNetworks as jest.Mock).mockReset();
      const { start } = store.getActions().network;
      const network = firstNetwork();
      await start(network.id);
      const { lightning } = firstNetwork().nodes;
      expect(lightning[0].ports.grpc).toBe(10001);
      expect(lightning[4].ports.grpc).toBe(10005);
      expect(injections.dockerService.saveComposeFile).toHaveBeenCalledTimes(0);
      expect(injections.dockerService.saveNetworks).toHaveBeenCalledTimes(0);
    });

    it('should save compose file and networks when a port is in use', async () => {
      const portsInUse = [10001];
      detectPortMock.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );

      // add a second network to be sure updating works
      await store.getActions().network.addNetwork({
        ...addNetworkArgs,
        name: 'test2',
        description: 'test2 description',
      });
      (injections.dockerService.saveComposeFile as jest.Mock).mockReset();
      (injections.dockerService.saveNetworks as jest.Mock).mockReset();
      const { start } = store.getActions().network;
      const network = firstNetwork();
      await start(network.id);
      const { lightning } = firstNetwork().nodes;
      expect(lightning[0].ports.grpc).toBe(10002);
      expect(lightning[4].ports.grpc).toBe(10005);
      expect(injections.dockerService.saveComposeFile).toHaveBeenCalledTimes(1);
      expect(injections.dockerService.saveNetworks).toHaveBeenCalledTimes(1);
    });

    it('should not let one node failing to connect peers block the rest', async () => {
      const err = new Error('test-error');
      // raise an error for the 3rd call to connect peers
      lightningServiceMock.connectPeers.mockResolvedValueOnce();
      lightningServiceMock.connectPeers.mockResolvedValueOnce();
      lightningServiceMock.connectPeers.mockRejectedValueOnce(err);
      lightningServiceMock.connectPeers.mockResolvedValueOnce();
      lightningServiceMock.connectPeers.mockResolvedValueOnce();
      const { start } = store.getActions().network;
      const network = firstNetwork();
      await start(network.id);
      await waitFor(() => {
        // all 5 nodes are still attempted, even though the 3rd one rejected
        expect(lightningServiceMock.connectPeers).toHaveBeenCalledTimes(5);
      });
      // the error is swallowed per-node rather than aborting the whole sweep
      expect(logMock.info).not.toHaveBeenCalledWith(
        'Failed to connect all LN peers',
        err,
      );
    });

    it('should log an error if adding LN listeners fails', async () => {
      const err = new Error('test-error');
      lightningServiceMock.addListenerToNode.mockRejectedValue(err);
      const { start } = store.getActions().network;
      await start(firstNetwork().id);
      await waitFor(() => {
        expect(logMock.info).toHaveBeenCalledWith('Failed to connect all LN peers', err);
      });
    });

    it('should throw an error if a custom node image is missing', async () => {
      const { networks } = store.getState().network;
      networks[0].nodes.lightning[0].docker.image = 'custom-image:latest';
      store.getActions().network.setNetworks(networks);
      const { start } = store.getActions().network;
      const errMsg =
        'Cannot start the network because it contains custom node images that are not available on this machine: custom-image:latest';
      await expect(start(firstNetwork().id)).rejects.toThrow(errMsg);
    });

    it('should wait for lightning nodes to be online then add listeners', async () => {
      const { monitorStartup } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        expect(lightningServiceMock.waitUntilOnline).toHaveBeenCalled();
        expect(lightningServiceMock.addListenerToNode).toHaveBeenCalled();
      });
    });
  });

  describe('Stopping', () => {
    beforeEach(() => {
      const { addNetwork } = store.getActions().network;
      addNetwork(addNetworkArgs);
    });

    it('should stop a network by id', async () => {
      const { stop } = store.getActions().network;
      await stop(firstNetwork().id);
      expect(firstNetwork().status).toBe(Status.Stopped);
    });

    it('should update all node statuses when a network is stopped', async () => {
      const { stop } = store.getActions().network;
      await stop(firstNetwork().id);
      const { bitcoin, lightning } = firstNetwork().nodes;
      bitcoin.forEach(node => expect(node.status).toBe(Status.Stopped));
      lightning.forEach(node => expect(node.status).toBe(Status.Stopped));
    });

    it('should fail to stop a network with an invalid id', async () => {
      const { stop } = store.getActions().network;
      await expect(stop(10)).rejects.toThrow();
    });

    it('should update all node statuses when a network fails to stop', async () => {
      const { stop } = store.getActions().network;
      // mock dockerService.stop to throw an error
      const mockDockerStart = injections.dockerService.stop as jest.Mock;
      mockDockerStart.mockRejectedValueOnce(new Error('stop failed'));
      // call stop
      await expect(stop(firstNetwork().id)).rejects.toThrow('stop failed');
      // verify error statuses
      const network = firstNetwork();
      const { bitcoin, lightning } = network.nodes;
      expect(network.status).toBe(Status.Error);
      bitcoin.forEach(node => expect(node.status).toBe(Status.Error));
      lightning.forEach(node => expect(node.status).toBe(Status.Error));
    });

    it('should call the dockerService when stopping a network', async () => {
      const { stop } = store.getActions().network;
      await stop(firstNetwork().id);
      expect(injections.dockerService.stop).toHaveBeenCalledWith(firstNetwork());
    });

    it('should call removeListener for lightning nodes when stopping a network', async () => {
      const { stop } = store.getActions().network;
      await stop(firstNetwork().id);
      expect(lightningServiceMock.removeListener).toHaveBeenCalled();
    });

    it('should remove the simulation when stopping a network', async () => {
      const { stop } = store.getActions().network;
      const network = firstNetwork();
      network.simulation = {
        activity: [
          {
            id: 0,
            source: network.nodes.lightning[0].name,
            destination: network.nodes.lightning[1].name,
            intervalSecs: 10,
            amountMsat: 1000000,
          },
        ],
        status: Status.Stopped,
      };
      await stop(firstNetwork().id);
      expect(injections.dockerService.removeSimulation).toHaveBeenCalled();
    });
  });

  describe('Stop all', () => {
    beforeEach(() => {
      const { addNetwork } = store.getActions().network;
      addNetwork(addNetworkArgs);
    });

    it('should shutdown immediately for stopped networks', async () => {
      const { stopAll } = store.getActions().network;
      await stopAll();
      expect(electronMock.ipcRenderer.send).toHaveBeenCalledWith('docker-shut-down');
    });

    it('should stop the started networks', async () => {
      const { stopAll, setStatus } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Started });
      await stopAll();
      const { networks } = store.getState().network;
      expect(networks.filter(n => n.status !== Status.Stopped)).toHaveLength(0);
      expect(firstNetwork().status).toBe(Status.Stopped);
    });

    it('should handle a delay when stopping the networks', async () => {
      jest.useFakeTimers();
      asyncUtilMock.delay.mockResolvedValue(0);
      const { stopAll, setStatus } = store.getActions().network;

      setStatus({ id: firstNetwork().id, status: Status.Started });
      await stopAll();
      expect(setInterval).toHaveBeenCalledTimes(1);

      // simulate the interval being called with Stopping nodes
      setStatus({ id: firstNetwork().id, status: Status.Stopping });
      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(firstNetwork().status).toBe(Status.Stopped);
      });
      await Promise.resolve();
      expect(electronMock.ipcRenderer.send).not.toHaveBeenCalled();

      // simulate the interval being called with Stopped nodes
      setStatus({ id: firstNetwork().id, status: Status.Stopped });
      jest.advanceTimersByTime(2000);

      // confirm the IPC message is sent
      await waitFor(() => {
        expect(electronMock.ipcRenderer.send).toHaveBeenCalledWith('docker-shut-down');
      });
      jest.useRealTimers();
    });

    it('should clean up an Error network before quitting', async () => {
      jest.useFakeTimers();
      const { stopAll, setStatus } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Error });

      await stopAll();

      expect(injections.dockerService.stop).toHaveBeenCalledTimes(1);
      expect(electronMock.ipcRenderer.send).not.toHaveBeenCalled();
      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(electronMock.ipcRenderer.send).toHaveBeenCalledWith('docker-shut-down');
      });
      jest.useRealTimers();
    });

    it('should quit after bounded failures when stopping a network fails', async () => {
      jest.useFakeTimers();
      (injections.dockerService.stop as jest.Mock).mockRejectedValue(
        new Error('docker unavailable'),
      );
      const { stopAll, setStatus } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Started });

      await stopAll();
      expect(electronMock.ipcRenderer.send).not.toHaveBeenCalled();

      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(injections.dockerService.stop).toHaveBeenCalledTimes(2);
      });

      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(electronMock.ipcRenderer.send).toHaveBeenCalledWith('docker-shut-down');
      });
      jest.useRealTimers();
    });

    it('should not start overlapping shutdown retries', async () => {
      jest.useFakeTimers();
      let finishRetry!: () => void;
      const retryPending = new Promise<void>(resolve => (finishRetry = resolve));
      (injections.dockerService.stop as jest.Mock)
        .mockRejectedValueOnce(new Error('first stop failed'))
        .mockImplementationOnce(async () => {
          await retryPending;
        });
      const { stopAll, setStatus } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Started });

      await stopAll();
      expect(injections.dockerService.stop).toHaveBeenCalledTimes(1);

      // the first interval tick starts a retry that takes longer than 2s
      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(injections.dockerService.stop).toHaveBeenCalledTimes(2);
      });

      // the next tick must not launch another stop while the retry is running
      jest.advanceTimersByTime(2000);
      await Promise.resolve();
      expect(injections.dockerService.stop).toHaveBeenCalledTimes(2);

      finishRetry();
      await waitFor(() => {
        expect(firstNetwork().status).toBe(Status.Stopped);
      });
      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(electronMock.ipcRenderer.send).toHaveBeenCalledWith('docker-shut-down');
      });
      jest.useRealTimers();
    });
  });

  describe('Toggle', () => {
    beforeEach(() => {
      const { addNetwork } = store.getActions().network;
      addNetwork(addNetworkArgs);
    });

    it('should start if its currently stopped', async () => {
      const { toggle } = store.getActions().network;
      await toggle(firstNetwork().id);
      expect(firstNetwork().status).toBe(Status.Started);
    });

    it('should restart if its currently error', async () => {
      const { setStatus, toggle } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Error });
      await toggle(id);
      expect(firstNetwork().status).toBe(Status.Started);
    });

    it('should stop if its currently started', async () => {
      const { setStatus, toggle } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Started });
      await toggle(id);
      expect(firstNetwork().status).toBe(Status.Stopped);
    });

    it('should do nothing if its currently starting', async () => {
      const { setStatus, toggle } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Starting });
      await toggle(id);
      expect(firstNetwork().status).toBe(Status.Starting);
    });

    it('should do nothing if its currently stopping', async () => {
      const { setStatus, toggle } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Stopping });
      await toggle(id);
      expect(firstNetwork().status).toBe(Status.Stopping);
    });

    it('should fail to toggle a network with an invalid id', async () => {
      const { toggle } = store.getActions().network;
      await expect(toggle(10)).rejects.toThrow();
    });
  });

  describe('Toggle Node', () => {
    const firstNode = () => firstNetwork().nodes.lightning[0];

    const setSimulation = (status: Status) => {
      const net = firstNetwork();
      net.simulation = {
        activity: [
          {
            id: 0,
            source: net.nodes.lightning[0].name,
            destination: net.nodes.lightning[1].name,
            intervalSecs: 10,
            amountMsat: 1000000,
          },
        ],
        status,
      };
    };

    const defer = () => {
      let resolve!: () => void;
      const promise = new Promise<void>(r => (resolve = r));
      return { promise, resolve };
    };

    beforeEach(() => {
      detectPortMock.mockImplementation(port => Promise.resolve(port));
      const { addNetwork } = store.getActions().network;
      addNetwork(addNetworkArgs);
    });

    it('should start node if its currently stopped', async () => {
      const { toggleNode } = store.getActions().network;
      await toggleNode(firstNode());
      expect(firstNode().status).toBe(Status.Started);
      expect(firstNetwork().status).toBe(Status.Started);
    });

    it('should restart node if its currently error', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Error });
      await toggleNode(firstNode());
      expect(firstNode().status).toBe(Status.Started);
      expect(firstNetwork().status).toBe(Status.Started);
    });

    it('should not restart a node when two stop requests are queued', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      const id = firstNetwork().id;
      const target = () => firstNetwork().nodes.lightning[0];
      const holder = () => firstNetwork().nodes.lightning[1];
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: target().name });

      const hold = defer();
      (injections.dockerService.startNode as jest.Mock).mockImplementationOnce(
        async () => {
          await hold.promise;
        },
      );

      const waiting = toggleNode(holder());
      await waitFor(() => {
        expect(injections.dockerService.startNode).toHaveBeenCalledTimes(1);
      });

      const stop1 = toggleNode(target());
      const stop2 = toggleNode(target());

      expect(injections.dockerService.stopNode).not.toHaveBeenCalled();

      hold.resolve();
      await Promise.all([waiting, stop1, stop2]);

      expect(injections.dockerService.stopNode).toHaveBeenCalledTimes(2);
      expect(injections.dockerService.startNode).toHaveBeenCalledTimes(1);
      expect(target().status).toBe(Status.Stopped);
    });

    it('should stop node if its currently started', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Started });
      await toggleNode(firstNode());
      expect(firstNode().status).toBe(Status.Stopped);
    });

    it('should not stop a node when two start requests are queued', async () => {
      const { setStatus, toggleNode } = store.getActions().network;

      const id = firstNetwork().id;
      const target = () => firstNetwork().nodes.lightning[1];
      const holder = () => firstNetwork().nodes.lightning[0];
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: holder().name });

      const hold = defer();
      (injections.dockerService.stopNode as jest.Mock).mockImplementationOnce(
        async () => {
          await hold.promise;
        },
      );

      const waiting = toggleNode(holder());
      await waitFor(() => {
        expect(injections.dockerService.stopNode).toHaveBeenCalledTimes(1);
      });

      const start1 = toggleNode(target());
      const start2 = toggleNode(target());

      expect(injections.dockerService.startNode).not.toHaveBeenCalled();

      hold.resolve();
      await Promise.all([waiting, start1, start2]);

      expect(injections.dockerService.startNode).toHaveBeenCalledTimes(2);
      expect(injections.dockerService.stopNode).toHaveBeenCalledTimes(1);

      await waitFor(() => {
        expect(target().status).toBe(Status.Started);
      });
    });

    it('should refresh node settings for queued starts', async () => {
      const { toggleNode, setNetworks } = store.getActions().network;
      const holder = firstNetwork().nodes.lightning[0];
      const stale = firstNetwork().nodes.lightning[1] as CLightningNode;
      const newRest = stale.ports.rest! + 1;

      const hold = defer();
      (injections.dockerService.startNode as jest.Mock).mockImplementationOnce(
        async () => {
          await hold.promise;
        },
      );

      const first = toggleNode(holder);
      await waitFor(() => {
        expect(injections.dockerService.startNode).toHaveBeenCalledTimes(1);
      });

      // first operation assigns a new port to the second node in state
      const network = firstNetwork();
      setNetworks([
        {
          ...network,
          nodes: {
            ...network.nodes,
            lightning: network.nodes.lightning.map(n =>
              n.name === stale.name ? { ...n, ports: { ...n.ports, rest: newRest } } : n,
            ),
          },
        },
      ]);

      const second = toggleNode(stale);
      expect(injections.dockerService.startNode).toHaveBeenCalledTimes(1);

      hold.resolve();
      await Promise.all([first, second]);

      expect(injections.dockerService.startNode).toHaveBeenCalledTimes(2);
      expect(injections.dockerService.startNode).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          name: stale.name,
          ports: expect.objectContaining({ rest: newRest }),
        }),
      );
    });

    it('should do nothing node if its currently starting', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Starting });
      await toggleNode(firstNode());
      expect(firstNode().status).toBe(Status.Starting);
    });

    it('should do nothing node if its currently stopping', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      setStatus({ id: firstNetwork().id, status: Status.Stopping });
      await toggleNode(firstNode());
      expect(firstNode().status).toBe(Status.Stopping);
    });

    it('should set network status to stopped when stoppinf its last active node', async () => {
      const { setStatus, toggleNode } = store.getActions().network;

      const id = firstNetwork().id;
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: firstNode().name });

      await toggleNode(firstNode());

      expect(firstNode().status).toBe(Status.Stopped);
      expect(firstNetwork().status).toBe(Status.Stopped);
    });

    it('should keep network started when stopping one of multiple active nodes', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      const id = firstNetwork().id;
      const [alice, bob] = firstNetwork().nodes.lightning;
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: alice.name });
      setStatus({ id, status: Status.Started, only: bob.name });

      await toggleNode(firstNode());

      expect(firstNode().status).toBe(Status.Stopped);
      expect(firstNetwork().status).toBe(Status.Started);
    });

    it('should set network status to error when starting a node fails', async () => {
      (injections.dockerService.startNode as jest.Mock).mockRejectedValueOnce(
        new Error('start failed'),
      );
      const { toggleNode } = store.getActions().network;
      await expect(toggleNode(firstNode())).rejects.toThrow('start failed');
      expect(firstNode().status).toBe(Status.Error);
      expect(firstNetwork().status).toBe(Status.Error);
    });

    it('should set network status to error when stopping a node fails', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: firstNode().name });
      (injections.dockerService.stopNode as jest.Mock).mockRejectedValueOnce(
        new Error('stop failed'),
      );
      await expect(toggleNode(firstNode())).rejects.toThrow('stop failed');
      expect(firstNode().status).toBe(Status.Error);
      expect(firstNetwork().status).toBe(Status.Error);
    });

    it('should fail to toggle a node with an invalid id', async () => {
      const { toggleNode } = store.getActions().network;
      const node = firstNode();
      node.networkId = 10;
      await expect(toggleNode(node)).rejects.toThrow();
    });

    it('should update node ports when starting', async () => {
      const portsInUse = [8084];
      detectPortMock.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      const { toggleNode } = store.getActions().network;
      let node = firstNetwork().nodes.lightning[4];
      await toggleNode(node);
      // get a reference to the updated nodes
      node = firstNetwork().nodes.lightning[4];
      expect(node.ports.rest).toBe(8085);
    });

    it('should start the node with its updated ports, not the stale ones', async () => {
      const staleNode = firstNetwork().nodes.lightning[1] as CLightningNode;
      const staleRestPort = staleNode.ports.rest;
      const portsInUse = [staleRestPort];
      detectPortMock.mockImplementation(port =>
        Promise.resolve(portsInUse.includes(port) ? port + 1 : port),
      );
      const { toggleNode } = store.getActions().network;
      await toggleNode(staleNode);
      expect(injections.dockerService.startNode).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          ports: expect.objectContaining({ rest: staleRestPort + 1 }),
        }),
      );
    });

    it('should fall back to the passed-in node if it is renamed elsewhere while ports are being checked', async () => {
      const targetNode = firstNetwork().nodes.lightning[1] as CLightningNode;
      const originalName = targetNode.name;
      const conflictPort = targetNode.ports.rest;

      detectPortMock.mockImplementation(async (port: number) => {
        if (port === conflictPort) {
          const { setNetworks } = store.getActions().network;
          const network = firstNetwork();
          setNetworks([
            {
              ...network,
              nodes: {
                ...network.nodes,
                lightning: network.nodes.lightning.map(n =>
                  n.name === originalName ? { ...n, name: 'renamed-elsewhere' } : n,
                ),
              },
            },
          ]);
          return port + 1;
        }
        return port;
      });

      const { toggleNode } = store.getActions().network;
      await toggleNode(targetNode);
      expect(injections.dockerService.startNode).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ name: originalName }),
      );
    });

    it('should set network status to error when node readiness fails after docker start', async () => {
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new Error('readiness failed'),
      );
      const { toggleNode } = store.getActions().network;

      await toggleNode(firstNode());

      await waitFor(() => {
        expect(firstNode().status).toBe(Status.Error);
        expect(firstNetwork().status).toBe(Status.Error);
      });
    });

    it('should finish network work before publishing Stopped', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: firstNode().name });
      setSimulation(Status.Started);

      let finishStop!: () => void;
      const simStopped = new Promise<void>(resolve => (finishStop = resolve));
      (injections.dockerService.stopSimulation as jest.Mock).mockImplementation(
        async () => {
          await simStopped;
        },
      );

      const promise = toggleNode(firstNode());

      await waitFor(() => {
        expect(injections.dockerService.stopSimulation).toHaveBeenCalled();
      });
      expect(firstNetwork().status).toBe(Status.Stopping);

      finishStop();
      await promise;

      expect(firstNetwork().status).toBe(Status.Stopped);
      expect(firstNetwork().simulation?.status).toBe(Status.Stopped);
      expect(firstNetwork().simulation).toBeDefined();
      expect(injections.dockerService.stop).toHaveBeenCalled();
    });

    it('should not stop simulation when other nodes remain active', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      const id = firstNetwork().id;
      const [alice, bob] = firstNetwork().nodes.lightning;
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: alice.name });
      setStatus({ id, status: Status.Started, only: bob.name });
      setSimulation(Status.Started);

      await toggleNode(alice);

      expect(injections.dockerService.stopSimulation).not.toHaveBeenCalled();
      expect(injections.dockerService.stop).not.toHaveBeenCalled();
      expect(firstNetwork().status).toBe(Status.Started);
    });

    it('should set network status to error when stopping network work fails', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: firstNode().name });
      setSimulation(Status.Started);
      (injections.dockerService.stopSimulation as jest.Mock).mockRejectedValueOnce(
        new Error('sim stop failed'),
      );

      await expect(toggleNode(firstNode())).rejects.toThrow('sim stop failed');
      expect(firstNetwork().status).toBe(Status.Error);
    });

    it('should serialize a concurrent start with last-node cleanup', async () => {
      const { setStatus, toggleNode } = store.getActions().network;
      const id = firstNetwork().id;
      setStatus({ id, status: Status.Started, all: false });
      setStatus({ id, status: Status.Started, only: firstNode().name });
      setSimulation(Status.Started);

      const order: string[] = [];
      let finishSimStop!: () => void;
      const simStopped = new Promise<void>(resolve => (finishSimStop = resolve));
      (injections.dockerService.stopSimulation as jest.Mock).mockImplementation(
        async () => {
          order.push('sim-stop');
          await simStopped;
        },
      );
      (injections.dockerService.stop as jest.Mock).mockImplementation(async () => {
        order.push('compose-down');
      });
      (injections.dockerService.startNode as jest.Mock).mockImplementation(async () => {
        order.push('compose-up');
      });

      const toStop = firstNode();
      const toStart = firstNetwork().nodes.lightning[1];

      const stopping = toggleNode(toStop);
      await waitFor(() => {
        expect(injections.dockerService.stopSimulation).toHaveBeenCalled();
      });

      const starting = toggleNode(toStart);
      expect(injections.dockerService.startNode).not.toHaveBeenCalled();

      finishSimStop();
      await Promise.all([stopping, starting]);

      expect(order.indexOf('compose-down')).toBeLessThan(order.indexOf('compose-up'));
      expect(injections.dockerService.stop).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(firstNetwork().nodes.lightning[1].status).toBe(Status.Started);
      });
    });

    it('should release the network lock after a failed operation', async () => {
      (injections.dockerService.startNode as jest.Mock).mockRejectedValueOnce(
        new Error('failed to release the network'),
      );
      const { toggleNode } = store.getActions().network;

      await expect(toggleNode(firstNode())).rejects.toThrow(
        'failed to release the network',
      );
      await expect(toggleNode(firstNode())).resolves.toBeUndefined();
      expect(injections.dockerService.startNode).toHaveBeenCalledTimes(2);
    });
  });

  describe('TAP network', () => {
    beforeEach(() => {
      (() => {
        const network = getNetwork(1, 'test network', Status.Stopped, 2);
        store.getActions().network.setNetworks([network]);
        const chart = initChartFromNetwork(network);
        store.getActions().designer.setChart({ id: network.id, chart });
        store.getActions().designer.setActiveId(network.id);
        return network;
      })();
    });

    it('should remove a tap network', async () => {
      await store.getActions().network.remove(firstNetwork().id);
      expect(firstNetwork()).toBeUndefined();
    });

    it('should throw when removing a node with an invalid network id', async () => {
      const node = {
        ...firstNetwork().nodes.tap[0],
        networkId: 999,
      };
      const { removeTapNode } = store.getActions().network;
      await expect(removeTapNode({ node })).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });

    it('should set tap node status to error if the node startup fails', async () => {
      tapServiceMock.waitUntilOnline.mockRejectedValue(new Error('test-error'));
      const { start } = store.getActions().network;
      await start(firstNetwork().id);
      const { tap } = firstNetwork().nodes;
      tap.forEach(node => expect(node.status).toBe(Status.Error));
      tap.forEach(node => expect(node.errorMsg).toBe('test-error'));
    });
    it('should update the backend LND node', async () => {
      const { updateTapBackendNode } = store.getActions().network;
      const { id, nodes } = firstNetwork();
      const tapdNode = nodes.tap[0] as TapdNode;
      expect(tapdNode.lndName).toBe('alice');
      await updateTapBackendNode({ id, lndName: 'bob', tapName: 'alice-tap' });
      expect(tapdNode.lndName).toBe('bob');
    });

    it('should throw an error if the network id is not valid', async () => {
      const { updateTapBackendNode } = store.getActions().network;
      const args = { id: 999, tapName: 'alice-tap', lndName: 'alice' };
      await expect(updateTapBackendNode(args)).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });

    it('should throw an error if the tap node name is not valid', async () => {
      const { updateTapBackendNode } = store.getActions().network;
      const args = { id: firstNetwork().id, tapName: 'xxx', lndName: 'alice' };
      await expect(updateTapBackendNode(args)).rejects.toThrow(
        "The node 'xxx' was not found.",
      );
    });

    it('should throw an error if the LND node name is not valid', async () => {
      const { updateTapBackendNode } = store.getActions().network;
      const args = { id: firstNetwork().id, tapName: 'alice', lndName: 'xxx' };
      await expect(updateTapBackendNode(args)).rejects.toThrow(
        "The node 'xxx' was not found.",
      );
    });

    it('should throw an error if the LND node name is already set on the tap node', async () => {
      const { updateTapBackendNode } = store.getActions().network;
      const args = {
        id: firstNetwork().id,
        tapName: 'alice-tap',
        lndName: 'alice',
      };
      await expect(updateTapBackendNode(args)).rejects.toThrow(
        "The node 'alice-tap' is already connected to 'alice'",
      );
    });
  });

  describe('Monitor Status', () => {
    beforeEach(() => {
      const { addNetwork } = store.getActions().network;
      addNetwork(addNetworkArgs);
    });

    it('should do nothing if no nodes are provided', async () => {
      const { monitorStartup } = store.getActions().network;
      await monitorStartup([]);
      expect(lightningServiceMock.waitUntilOnline).not.toHaveBeenCalled();
      expect(bitcoinServiceMock.waitUntilOnline).not.toHaveBeenCalled();
    });

    it('should fail with an invalid network id', async () => {
      const { monitorStartup } = store.getActions().network;
      const node = firstNetwork().nodes.lightning[0];
      node.networkId = 10;
      await expect(monitorStartup([node])).rejects.toThrow();
    });

    it('should keep a bitcoin node Starting until wallet startup steps finish', async () => {
      let finishWallet!: () => void;
      const walletReady = new Promise<void>(resolve => (finishWallet = resolve));
      bitcoinServiceMock.waitUntilOnline.mockResolvedValue();
      bitcoinServiceMock.connectPeers.mockResolvedValue();
      bitcoinServiceMock.createDefaultWallet.mockReturnValue(walletReady);

      const { monitorStartup, setStatus } = store.getActions().network;
      const network = firstNetwork();
      const btcNodeName = network.nodes.bitcoin[0].name;
      setStatus({ id: network.id, status: Status.Starting, only: btcNodeName });

      const promise = monitorStartup(network.nodes.bitcoin);

      await waitFor(() => {
        expect(bitcoinServiceMock.createDefaultWallet).toHaveBeenCalled();
      });

      expect(firstNetwork().nodes.bitcoin[0].status).toBe(Status.Starting);

      finishWallet();
      await promise;
      expect(firstNetwork().nodes.bitcoin[0].status).toBe(Status.Started);
    });

    it('should set a bitcoin node to Error when wallet creation fails', async () => {
      bitcoinServiceMock.waitUntilOnline.mockResolvedValue();
      bitcoinServiceMock.connectPeers.mockResolvedValue();
      bitcoinServiceMock.createDefaultWallet.mockRejectedValue(
        new Error('wallet creation failed'),
      );

      const { monitorStartup, setStatus } = store.getActions().network;
      const network = firstNetwork();

      const btcNodeName = network.nodes.bitcoin[0].name;
      setStatus({ id: network.id, status: Status.Starting, only: btcNodeName });

      await monitorStartup(network.nodes.bitcoin);

      expect(firstNetwork().nodes.bitcoin[0].status).toBe(Status.Error);
      expect(firstNetwork().nodes.bitcoin[0].errorMsg).toBe('wallet creation failed');
    });

    it('should wait for lightning nodes then connect peers', async () => {
      const { monitorStartup } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        expect(lightningServiceMock.waitUntilOnline).toHaveBeenCalled();
        expect(lightningServiceMock.connectPeers).toHaveBeenCalled();
      });
    });

    it('should wait for bitcoin nodes then connect peers', async () => {
      const { monitorStartup } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.bitcoin);
      await waitFor(() => {
        expect(bitcoinServiceMock.waitUntilOnline).toHaveBeenCalled();
        expect(bitcoinServiceMock.connectPeers).toHaveBeenCalled();
      });
    });

    it('should do nothing for unknown node type', async () => {
      const { monitorStartup } = store.getActions().network;
      const { bitcoin } = firstNetwork().nodes;
      bitcoin[0].type = 'asdf' as any;
      await monitorStartup(bitcoin);
      expect(bitcoinServiceMock.waitUntilOnline).not.toHaveBeenCalled();
    });

    it('should set lightning node status to Locked when waitUntilOnline aborts', async () => {
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      const { monitorStartup } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        const { lightning } = firstNetwork().nodes;
        lightning
          .filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });
    });

    it('should detect a wallet unlocked outside of Polar and update the status', async () => {
      jest.useFakeTimers();
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      lndServiceMock.getWalletState.mockResolvedValue('LOCKED');
      const { monitorStartup } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      const lndNodeNames = firstNetwork()
        .nodes.lightning.filter(n => n.implementation === 'LND')
        .map(n => n.name);
      await waitFor(() => {
        const { lightning } = firstNetwork().nodes;
        lightning
          .filter(n => lndNodeNames.includes(n.name))
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });

      // still locked on this poll tick - the node should remain Locked
      jest.advanceTimersByTime(3000);
      await waitFor(() => {
        expect(lndServiceMock.getWalletState).toHaveBeenCalled();
      });
      firstNetwork()
        .nodes.lightning.filter(n => lndNodeNames.includes(n.name))
        .forEach(n => expect(n.status).toBe(Status.Locked));

      // simulate the wallet being unlocked outside of Polar
      lndServiceMock.getWalletState.mockResolvedValue('RPC_ACTIVE');
      lightningServiceMock.waitUntilOnline.mockResolvedValue();
      jest.advanceTimersByTime(3000);

      await waitFor(() => {
        const { lightning } = firstNetwork().nodes;
        lightning
          .filter(n => lndNodeNames.includes(n.name))
          .forEach(n => expect(n.status).toBe(Status.Started));
      });
      jest.useRealTimers();
    });

    it('should stop polling for an unlock once the node is no longer Locked', async () => {
      jest.useFakeTimers();
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      lndServiceMock.getWalletState.mockResolvedValue('LOCKED');
      const { monitorStartup, setStatus } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        const { lightning } = firstNetwork().nodes;
        lightning
          .filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });

      setStatus({ id: firstNetwork().id, status: Status.Stopped });
      lndServiceMock.getWalletState.mockClear();
      jest.advanceTimersByTime(3000);
      expect(lndServiceMock.getWalletState).not.toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('should not stack a second poller when monitorStartup runs again for a Locked node', async () => {
      jest.useFakeTimers();
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      lndServiceMock.getWalletState.mockResolvedValue('LOCKED');
      const { monitorStartup } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        const { lightning } = firstNetwork().nodes;
        lightning
          .filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });

      await monitorStartup(firstNetwork().nodes.lightning);
      lndServiceMock.getWalletState.mockClear();
      jest.advanceTimersByTime(3000);
      await waitFor(() => {
        // a single interval tick should poll exactly once per LND node
        const lndCount = firstNetwork().nodes.lightning.filter(
          n => n.implementation === 'LND',
        ).length;
        expect(lndServiceMock.getWalletState).toHaveBeenCalledTimes(lndCount);
      });
      jest.useRealTimers();
    });

    it('should ignore a stale poller callback whose timer was replaced', async () => {
      jest.useFakeTimers();
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      let resolveFirstPoll!: (state: any) => void;
      lndServiceMock.getWalletState.mockImplementation(
        () =>
          new Promise(resolve => {
            resolveFirstPoll = resolve;
          }),
      );
      const { monitorStartup } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        firstNetwork()
          .nodes.lightning.filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });
      jest.advanceTimersByTime(3000);

      await monitorStartup(firstNetwork().nodes.lightning);

      lightningServiceMock.waitUntilOnline.mockClear();
      resolveFirstPoll('RPC_ACTIVE');
      await Promise.resolve();
      await Promise.resolve();
      expect(lightningServiceMock.waitUntilOnline).not.toHaveBeenCalled();

      lndServiceMock.getWalletState.mockResolvedValue('RPC_ACTIVE');
      lightningServiceMock.waitUntilOnline.mockResolvedValue();
      jest.advanceTimersByTime(3000);
      await waitFor(() => {
        firstNetwork()
          .nodes.lightning.filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Started));
      });
      jest.useRealTimers();
    });

    it('should recompute network status when bitcoin readiness fails', async () => {
      bitcoinServiceMock.waitUntilOnline.mockRejectedValue(new Error('readiness failed'));
      const { monitorStartup, setStatus } = store.getActions().network;
      const btc = firstNetwork().nodes.bitcoin[0];
      setStatus({ id: btc.networkId, status: Status.Starting, only: btc.name });

      await monitorStartup([btc]);

      expect(firstNetwork().nodes.bitcoin[0].status).toBe(Status.Error);
      expect(firstNetwork().status).toBe(Status.Error);
    });
  });

  describe('Unlocking and Initializing', () => {
    beforeEach(() => {
      const { addNetwork } = store.getActions().network;
      addNetwork(addNetworkArgs);
    });

    const lndNode = () =>
      firstNetwork().nodes.lightning.find(n => n.implementation === 'LND') as LndNode;

    it('should unlock a node and wait for it to come online', async () => {
      lndServiceMock.unlockWallet.mockResolvedValue();
      lightningServiceMock.waitUntilOnline.mockResolvedValue();
      const { unlockNode } = store.getActions().network;
      const node = lndNode();
      await unlockNode({ node, password: 'polarpass' });
      expect(lndServiceMock.unlockWallet).toHaveBeenCalledWith(node, 'polarpass');
      expect(lndNode().status).toBe(Status.Started);
    });

    it('should propagate an error when unlocking with the wrong password', async () => {
      lndServiceMock.unlockWallet.mockRejectedValue(new Error('invalid passphrase'));
      const { unlockNode } = store.getActions().network;
      const node = lndNode();
      await expect(unlockNode({ node, password: 'wrong' })).rejects.toThrow(
        'invalid passphrase',
      );
    });

    it('should not fire a second monitorStartup when a poller tick lands mid-unlock', async () => {
      jest.useFakeTimers();
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      lndServiceMock.getWalletState.mockResolvedValue('LOCKED');
      const { monitorStartup, unlockNode } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        firstNetwork()
          .nodes.lightning.filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });

      const node = lndNode();
      let resolveUnlock!: () => void;
      lndServiceMock.unlockWallet.mockImplementation(
        () =>
          new Promise<void>(resolve => {
            resolveUnlock = resolve;
          }),
      );
      let resolveState!: (state: any) => void;
      lndServiceMock.getWalletState.mockImplementation((n: LndNode) =>
        n.name === node.name
          ? new Promise(resolve => {
              resolveState = resolve;
            })
          : Promise.resolve('LOCKED'),
      );
      lightningServiceMock.waitUntilOnline.mockClear();
      lightningServiceMock.waitUntilOnline.mockResolvedValue();

      const unlocking = unlockNode({ node, password: 'polarpass' });
      while (!lndServiceMock.unlockWallet.mock.calls.length) {
        await Promise.resolve();
      }

      jest.advanceTimersByTime(3000);
      resolveState('RPC_ACTIVE');
      await Promise.resolve();
      await Promise.resolve();
      resolveUnlock();
      await unlocking;

      expect(lightningServiceMock.waitUntilOnline).toHaveBeenCalledTimes(1);
      expect(lndNode().status).toBe(Status.Started);
      jest.useRealTimers();
    });

    it('should not fire a second monitorStartup when a poller tick resolves after the unlock finishes', async () => {
      jest.useFakeTimers();
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      lndServiceMock.getWalletState.mockResolvedValue('LOCKED');
      const { monitorStartup, unlockNode } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        firstNetwork()
          .nodes.lightning.filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });

      const node = lndNode();
      let resolveState!: (state: any) => void;
      lndServiceMock.getWalletState.mockImplementation((n: LndNode) =>
        n.name === node.name
          ? new Promise(resolve => {
              resolveState = resolve;
            })
          : Promise.resolve('LOCKED'),
      );
      lndServiceMock.unlockWallet.mockResolvedValue();
      lightningServiceMock.waitUntilOnline.mockClear();
      lightningServiceMock.waitUntilOnline.mockResolvedValue();

      jest.advanceTimersByTime(3000);
      await unlockNode({ node, password: 'polarpass' });
      resolveState('RPC_ACTIVE');
      await Promise.resolve();
      await Promise.resolve();

      expect(lightningServiceMock.waitUntilOnline).toHaveBeenCalledTimes(1);
      expect(lndNode().status).toBe(Status.Started);
      jest.useRealTimers();
    });

    it('should keep polling for an external unlock after a failed unlock attempt', async () => {
      jest.useFakeTimers();
      lightningServiceMock.waitUntilOnline.mockRejectedValue(
        new asyncUtil.AbortWaitError('wallet-locked'),
      );
      lndServiceMock.getWalletState.mockResolvedValue('LOCKED');
      const { monitorStartup, unlockNode } = store.getActions().network;
      await monitorStartup(firstNetwork().nodes.lightning);
      await waitFor(() => {
        firstNetwork()
          .nodes.lightning.filter(n => n.implementation === 'LND')
          .forEach(n => expect(n.status).toBe(Status.Locked));
      });

      lndServiceMock.unlockWallet.mockRejectedValue(new Error('invalid passphrase'));
      await expect(unlockNode({ node: lndNode(), password: 'wrong' })).rejects.toThrow(
        'invalid passphrase',
      );

      lndServiceMock.getWalletState.mockResolvedValue('RPC_ACTIVE');
      lightningServiceMock.waitUntilOnline.mockResolvedValue();
      jest.advanceTimersByTime(3000);
      await waitFor(() => expect(lndNode().status).toBe(Status.Started));
      jest.useRealTimers();
    });

    it('should initialize a node, wait for it to come online, and return the seed', async () => {
      const mnemonic = ['abandon', 'ability'];
      lndServiceMock.genSeed.mockResolvedValue(mnemonic);
      lndServiceMock.initWallet.mockResolvedValue(Buffer.from('admin-macaroon'));
      lightningServiceMock.waitUntilOnline.mockResolvedValue();
      const { initNode } = store.getActions().network;
      const node = lndNode();
      const result = await initNode({ node, password: 'polarpass' });
      expect(result).toEqual(mnemonic);
      expect(lndServiceMock.genSeed).toHaveBeenCalledWith(node);
      expect(lndServiceMock.initWallet).toHaveBeenCalledWith(node, 'polarpass', mnemonic);
      expect(lndNode().status).toBe(Status.Started);
    });

    it('should propagate an error when initialization fails', async () => {
      lndServiceMock.genSeed.mockRejectedValue(new Error('test-error'));
      const { initNode } = store.getActions().network;
      const node = lndNode();
      await expect(initNode({ node, password: 'polarpass' })).rejects.toThrow(
        'test-error',
      );
    });

    describe('restoring from a seed', () => {
      const mnemonic = Array.from({ length: 24 }, (_, i) => `word${i + 1}`);
      const backupFilePath = '/tmp/alice/channel.backup';

      beforeEach(() => {
        lndServiceMock.initWallet.mockResolvedValue(Buffer.from('admin-macaroon'));
        lightningServiceMock.waitUntilOnline.mockResolvedValue();
      });

      it('should restore the seed and channel backup in a single request', async () => {
        const backup = Buffer.from([0x00, 0xff, 0x80]);
        filesMock.readBuffer.mockResolvedValue(backup);
        const { restoreNode } = store.getActions().network;
        const node = lndNode();
        await restoreNode({ node, password: 'polarpass', mnemonic, backupFilePath });
        expect(filesMock.readBuffer).toHaveBeenCalledWith(backupFilePath);
        // the user's own words must be used, never a generated seed
        expect(lndServiceMock.genSeed).not.toHaveBeenCalled();
        expect(lndServiceMock.initWallet).toHaveBeenCalledWith(
          node,
          'polarpass',
          mnemonic,
          {
            channelBackup: backup,
            recoveryWindow: SEED_RESTORE_RECOVERY_WINDOW,
          },
        );
        expect(lndNode().status).toBe(Status.Started);
      });

      it('should restore the seed without a channel backup', async () => {
        const { restoreNode } = store.getActions().network;
        const node = lndNode();
        await restoreNode({ node, password: 'polarpass', mnemonic });
        expect(filesMock.readBuffer).not.toHaveBeenCalled();
        expect(lndServiceMock.genSeed).not.toHaveBeenCalled();
        expect(lndServiceMock.initWallet).toHaveBeenCalledWith(
          node,
          'polarpass',
          mnemonic,
          {
            channelBackup: undefined,
            recoveryWindow: SEED_RESTORE_RECOVERY_WINDOW,
          },
        );
        expect(lndNode().status).toBe(Status.Started);
        // there are no channels to close, so nothing should be mined
        expect(lndServiceMock.getRecoveredChannelPoints).not.toHaveBeenCalled();
        expect(bitcoinServiceMock.mine).not.toHaveBeenCalled();
      });

      describe('confirming the force-closes', () => {
        const backend = () => firstNetwork().nodes.bitcoin[0];

        // lets the detached force-close confirmation settle before asserting
        const flush = () => new Promise(resolve => setTimeout(resolve, 0));

        beforeEach(() => {
          filesMock.readBuffer.mockResolvedValue(Buffer.from('backup'));
          // run the poll condition once so its branches are exercised
          asyncUtilMock.waitFor.mockImplementation(async condition => condition());
          lndServiceMock.getRecoveredChannelPoints.mockResolvedValue([
            'txid1:0',
            'txid2:1',
          ]);
          // mining refreshes every started node's info afterwards
          bitcoinServiceMock.getBlockchainInfo.mockResolvedValue({ blocks: 10 } as any);
          bitcoinServiceMock.getWalletInfo.mockResolvedValue({ balance: 1 } as any);
          lightningServiceMock.getInfo.mockResolvedValue({ pubkey: 'abc' } as any);
          lightningServiceMock.getBalances.mockResolvedValue({} as any);
          lightningServiceMock.getChannels.mockResolvedValue([]);
          const { setStatus } = store.getActions().network;
          setStatus({ id: firstNetwork().id, status: Status.Started });
        });

        it('should mine one block once every channel is force-closed', async () => {
          bitcoinServiceMock.isOutputSpent.mockResolvedValue(true);
          const { restoreNode } = store.getActions().network;
          await restoreNode({
            node: lndNode(),
            password: 'polarpass',
            mnemonic,
            backupFilePath,
          });
          await flush();
          expect(asyncUtilMock.waitFor).toHaveBeenCalledWith(
            expect.any(Function),
            1000,
            FORCE_CLOSE_WAIT_TIMEOUT,
          );
          // each recovered channel's funding outpoint is checked by itself
          expect(bitcoinServiceMock.isOutputSpent).toHaveBeenCalledWith(
            backend(),
            'txid1',
            0,
          );
          expect(bitcoinServiceMock.isOutputSpent).toHaveBeenCalledWith(
            backend(),
            'txid2',
            1,
          );
          expect(bitcoinServiceMock.mine).toHaveBeenCalledWith(1, backend());
        });

        it('should not mine while no channel has been force-closed', async () => {
          // only a spend of a recovered funding output counts
          bitcoinServiceMock.isOutputSpent.mockResolvedValue(false);
          const { restoreNode } = store.getActions().network;
          await restoreNode({
            node: lndNode(),
            password: 'polarpass',
            mnemonic,
            backupFilePath,
          });
          await flush();
          expect(bitcoinServiceMock.mine).not.toHaveBeenCalled();
          // the restore itself still succeeded
          expect(lndNode().status).toBe(Status.Started);
        });

        it('should still mine when only some peers force-closed', async () => {
          // the wait times out, but the closes that did happen must confirm
          bitcoinServiceMock.isOutputSpent
            .mockResolvedValueOnce(true)
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(true)
            .mockResolvedValueOnce(false);
          const { restoreNode } = store.getActions().network;
          await restoreNode({
            node: lndNode(),
            password: 'polarpass',
            mnemonic,
            backupFilePath,
          });
          await flush();
          expect(bitcoinServiceMock.mine).toHaveBeenCalledWith(1, backend());
        });

        it('should not mine when the node recovered no channels', async () => {
          lndServiceMock.getRecoveredChannelPoints.mockResolvedValue([]);
          const { restoreNode } = store.getActions().network;
          await restoreNode({
            node: lndNode(),
            password: 'polarpass',
            mnemonic,
            backupFilePath,
          });
          await flush();
          expect(bitcoinServiceMock.isOutputSpent).not.toHaveBeenCalled();
          expect(bitcoinServiceMock.mine).not.toHaveBeenCalled();
          expect(logMock.info).toHaveBeenCalledWith(
            `No recovered channels found for '${
              lndNode().name
            }', skipping force-close confirmation`,
          );
        });

        it('should not keep the caller waiting on the force-close check', async () => {
          // the detached work must not run before restoreNode resolves
          bitcoinServiceMock.isOutputSpent.mockResolvedValue(true);
          const { restoreNode } = store.getActions().network;
          await restoreNode({
            node: lndNode(),
            password: 'polarpass',
            mnemonic,
            backupFilePath,
          });
          expect(bitcoinServiceMock.mine).not.toHaveBeenCalled();
          await flush();
          expect(bitcoinServiceMock.mine).toHaveBeenCalledWith(1, backend());
        });

        it('should not fail the restore if mining fails', async () => {
          bitcoinServiceMock.isOutputSpent.mockResolvedValue(true);
          bitcoinServiceMock.mine.mockRejectedValue(new Error('mine-error'));
          const { restoreNode } = store.getActions().network;
          await expect(
            restoreNode({
              node: lndNode(),
              password: 'polarpass',
              mnemonic,
              backupFilePath,
            }),
          ).resolves.toBeUndefined();
          await flush();
          expect(lndNode().status).toBe(Status.Started);
        });

        it('should not mine when the backend node is not running', async () => {
          const { restoreNode, setStatus } = store.getActions().network;
          setStatus({
            id: firstNetwork().id,
            status: Status.Stopped,
            only: backend().name,
          });
          await restoreNode({
            node: lndNode(),
            password: 'polarpass',
            mnemonic,
            backupFilePath,
          });
          expect(lndServiceMock.getRecoveredChannelPoints).not.toHaveBeenCalled();
          expect(bitcoinServiceMock.mine).not.toHaveBeenCalled();
        });

        it('should not mine when the backend node cannot be found', async () => {
          const { restoreNode } = store.getActions().network;
          const node = { ...lndNode(), backendName: 'does-not-exist' };
          await restoreNode({ node, password: 'polarpass', mnemonic, backupFilePath });
          expect(lndServiceMock.getRecoveredChannelPoints).not.toHaveBeenCalled();
          expect(bitcoinServiceMock.mine).not.toHaveBeenCalled();
        });
      });

      it('should propagate an error when the restore RPC fails', async () => {
        lndServiceMock.initWallet.mockRejectedValue(new Error('invalid seed'));
        const { restoreNode } = store.getActions().network;
        const node = lndNode();
        await expect(
          restoreNode({ node, password: 'polarpass', mnemonic }),
        ).rejects.toThrow('invalid seed');
        // startup monitoring must not begin for a wallet that was never created
        expect(lightningServiceMock.waitUntilOnline).not.toHaveBeenCalled();
        expect(lndNode().status).not.toBe(Status.Started);
      });

      it('should throw when the node fails to come online after restoring', async () => {
        filesMock.readBuffer.mockResolvedValue(Buffer.from('backup'));
        lightningServiceMock.waitUntilOnline.mockRejectedValue(new Error('timed out'));
        const { restoreNode } = store.getActions().network;
        const node = lndNode();
        await expect(
          restoreNode({ node, password: 'polarpass', mnemonic, backupFilePath }),
        ).rejects.toThrow(`The ${node.name} node is not started`);
        expect(lndNode().status).toBe(Status.Error);
        expect(lndServiceMock.getRecoveredChannelPoints).not.toHaveBeenCalled();
      });
    });
  });

  describe('ManualMineCount', () => {
    beforeEach(async () => {
      await store.getActions().network.addNetwork(addNetworkArgs);
    });

    it('should set manual mine count for a network', () => {
      const { setManualMineCount } = store.getActions().network;
      const networkId = firstNetwork().id;

      expect(firstNetwork().manualMineCount).toBe(6);
      setManualMineCount({ id: networkId, count: 10 });
      expect(firstNetwork().manualMineCount).toBe(10);
    });

    it('should fail to set manual mine count with invalid network id', () => {
      const { setManualMineCount } = store.getActions().network;
      expect(() => setManualMineCount({ id: 999, count: 10 })).toThrow(
        "Network with the id '999' was not found.",
      );
    });

    it('should update manual mine count and persist changes', async () => {
      const { updateManualMineCount } = store.getActions().network;
      const networkId = firstNetwork().id;
      await updateManualMineCount({ id: networkId, count: 15 });
      expect(firstNetwork().manualMineCount).toBe(15);
    });

    it('should fail to update manual mine count with invalid network id', () => {
      const { updateManualMineCount } = store.getActions().network;
      expect(() => updateManualMineCount({ id: 999, count: 10 })).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });
  });

  describe('Simulation', () => {
    beforeEach(() => {
      const { addNetwork } = store.getActions().network;
      addNetwork(addNetworkArgs);
    });

    it('should add simulation', async () => {
      const { addSimulation } = store.getActions().network;
      const network = firstNetwork();
      const config = {
        networkId: 10, // Set to a non-existent network id
        simulation: {
          activity: [
            {
              id: 0,
              source: network.nodes.lightning[0].name,
              destination: network.nodes.lightning[1].name,
              intervalSecs: 10,
              amountMsat: 1000000,
            },
          ],
          status: Status.Stopped,
        },
      };
      await expect(addSimulation(config)).rejects.toThrow();

      config.networkId = network.id; // Set to the correct network id
      await addSimulation(config);
      expect(network.simulation).toEqual(config.simulation);
      expect(injections.dockerService.saveComposeFile).toHaveBeenCalled();
    });

    it('should remove simulation', async () => {
      const { removeSimulation, addSimulation } = store.getActions().network;
      const network = firstNetwork();
      const config = {
        networkId: network.id,
        simulation: {
          activity: [
            {
              id: 0,
              source: network.nodes.lightning[0].name,
              destination: network.nodes.lightning[1].name,
              intervalSecs: 10,
              amountMsat: 1000000,
            },
          ],
          status: Status.Started,
        },
      };
      await addSimulation(config);
      expect(network.simulation).toEqual(config.simulation);
      config.networkId = 10; // Set to a non-existent network id
      await expect(
        removeSimulation({ id: 0, networkId: config.networkId }),
      ).rejects.toThrow();
      config.networkId = network.id; // Set to the correct network id
      await removeSimulation({ id: 0, networkId: config.networkId });
      expect(network.simulation?.activity.length).toBe(0);
      expect(injections.dockerService.saveComposeFile).toHaveBeenCalled();
    });

    it('should remove simulation when the network is stopped', async () => {
      const { addSimulation, stop } = store.getActions().network;
      const network = firstNetwork();
      const config = {
        networkId: network.id,
        simulation: {
          activity: [
            {
              id: 0,
              source: network.nodes.lightning[0].name,
              destination: network.nodes.lightning[1].name,
              intervalSecs: 10,
              amountMsat: 1000000,
            },
          ],
          status: Status.Started,
        },
      };
      await addSimulation(config);
      expect(network.simulation).toEqual(config.simulation);

      // Stop the network
      await stop(network.id);
      expect(network.status).toBe(Status.Stopped);
    });

    it('should error if the simulation is not found', async () => {
      const { removeSimulation } = store.getActions().network;
      const network = firstNetwork();
      await expect(removeSimulation({ id: 0, networkId: network.id })).rejects.toThrow();
    });

    it('should start and stop simulation', async () => {
      const { startSimulation, stopSimulation, addSimulation, start, setStatus } =
        store.getActions().network;
      const network = firstNetwork();
      const config = {
        networkId: network.id,
        simulation: {
          activity: [
            {
              id: 0,
              source: network.nodes.lightning[0].name,
              destination: network.nodes.lightning[1].name,
              intervalSecs: 10,
              amountMsat: 1000000,
            },
          ],
          status: Status.Stopped,
        },
      };
      await expect(startSimulation({ id: network.id + 10 })).rejects.toThrow(); // Throws if the network id is not valid
      // Throws if the simulation is not added to the network yet.
      await expect(startSimulation({ id: network.id })).rejects.toThrow();

      await addSimulation(config);
      expect(network.simulation).toEqual(config.simulation);

      // Start the network.
      await start(network.id);

      // Set the destination node to stopped. This throws if one of the nodes is not started.
      setStatus({
        id: network.id,
        status: Status.Stopped,
        only: network.nodes.lightning[1].name,
      });
      await expect(startSimulation({ id: network.id })).rejects.toThrow();

      // Set the destination node to started.
      setStatus({ id: network.id, status: Status.Started });
      await startSimulation({ id: network.id });
      expect(injections.dockerService.startSimulation).toHaveBeenCalled();

      // Throws if the network id is not valid.
      await expect(stopSimulation({ id: network.id + 10 })).rejects.toThrow();

      // Stop the simulation.
      await stopSimulation({ id: network.id });
      expect(injections.dockerService.stopSimulation).toHaveBeenCalled();
    });

    it('should fail for non-existent nodes', async () => {
      const { startSimulation, addSimulation, start } = store.getActions().network;
      const network = firstNetwork();
      const config = {
        networkId: network.id,
        simulation: {
          activity: [
            {
              id: 0,
              source: network.nodes.lightning[0].name,
              destination: network.nodes.lightning[1].name,
              intervalSecs: 10,
              amountMsat: 1000000,
            },
          ],
          status: Status.Stopped,
        },
      };

      const nonExistentNode = {
        ...network.nodes.lightning[0],
        name: 'non-existent', // Set to a non-existent node name
      };

      config.simulation.activity[0].source = nonExistentNode.name;
      await addSimulation(config);
      await start(network.id);
      await expect(startSimulation({ id: network.id })).rejects.toThrow();

      config.simulation.activity[0].source = network.nodes.lightning[0].name;
      config.simulation.activity[0].destination = nonExistentNode.name;
      await addSimulation(config);
      await expect(startSimulation({ id: network.id })).rejects.toThrow();
    });
  });

  describe('Other actions', () => {
    it('should remove a network', async () => {
      expect(store.getState().network.networks).toHaveLength(0);
      await store.getActions().network.addNetwork(addNetworkArgs);
      expect(store.getState().network.networks).toHaveLength(1);
      const networkId = firstNetwork().id;
      await store.getActions().network.remove(networkId);
      expect(store.getState().network.networks).toHaveLength(0);
    });

    it('should fail to set the status with an invalid id', () => {
      const { setStatus: setNetworkStatus } = store.getActions().network;
      expect(() => setNetworkStatus({ id: 10, status: Status.Starting })).toThrow();
    });

    it('should fail to rename with an invalid id', async () => {
      const { rename } = store.getActions().network;
      await expect(
        rename({ id: 10, name: 'asdf', description: 'qwerty' }),
      ).rejects.toThrow();
    });

    it('should fail to remove with an invalid id', async () => {
      const { remove } = store.getActions().network;
      await expect(remove(10)).rejects.toThrow();
    });

    it('should fail to update advanced options with an invalid id', async () => {
      const { addNetwork, updateAdvancedOptions } = store.getActions().network;
      addNetwork(addNetworkArgs);
      const node = {
        ...firstNetwork().nodes.lightning[0],
        networkId: 999,
      };
      await expect(updateAdvancedOptions({ node, command: '' })).rejects.toThrow();
    });

    it('should fail to get backend node with an invalid id', () => {
      const { addNetwork, getBackendNode } = store.getActions().network;
      addNetwork(addNetworkArgs);
      const lnNode = {
        ...firstNetwork().nodes.lightning[0],
        networkId: 10,
      };
      expect(() => getBackendNode(lnNode)).toThrow();
    });

    it('should fail to export with an invalid id', async () => {
      const { exportNetwork } = store.getActions().network;
      await expect(exportNetwork({ id: 10 })).rejects.toThrow();
    });

    it('should copy CLN volume data to host before exporting', async () => {
      dialogMock.showSaveDialog.mockResolvedValue({
        filePath: 'test.polar.zip',
      } as any);
      const { addNetwork, exportNetwork, setStatus } = store.getActions().network;
      await addNetwork(addNetworkArgs);
      const network = firstNetwork();
      setStatus({ id: network.id, status: Status.Stopped });

      await exportNetwork({ id: network.id });

      const clnNode = network.nodes.lightning.find(
        n => n.implementation === 'c-lightning',
      );
      expect(dockerServiceMock.copyVolumeToHost).toHaveBeenCalledWith(clnNode);
    });

    it('should not copy CLN volume data if the user aborts the export dialog', async () => {
      dialogMock.showSaveDialog.mockResolvedValue({} as any);
      const { addNetwork, exportNetwork, setStatus } = store.getActions().network;
      await addNetwork(addNetworkArgs);
      const network = firstNetwork();
      setStatus({ id: network.id, status: Status.Stopped });

      await exportNetwork({ id: network.id });

      expect(dockerServiceMock.copyVolumeToHost).not.toHaveBeenCalled();
    });

    it('should autoMine blocks when autoMine enabled', async () => {
      jest.useFakeTimers();

      const { addNetwork } = store.getActions().network;
      await addNetwork(addNetworkArgs);
      const { networks } = store.getState().network;

      await store
        .getActions()
        .network.autoMine({ id: networks[0].id, mode: AutoMineMode.Auto30s });

      jest.advanceTimersByTime(65000);
      expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(2);

      await store
        .getActions()
        .network.autoMine({ id: networks[0].id, mode: AutoMineMode.AutoOff });

      jest.advanceTimersByTime(65000);
      // the call count is not incremented
      expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(2);

      jest.useRealTimers();
    });

    it('should fail to setAutoMineMode with an invalid id', async () => {
      const { setAutoMineMode } = store.getActions().network;
      expect(() => setAutoMineMode({ id: 10, mode: AutoMineMode.Auto30s })).toThrow();
    });

    it('should fail to autoMine blocks with an invalid id', async () => {
      const { autoMine } = store.getActions().network;
      await expect(autoMine({ id: 10, mode: AutoMineMode.Auto30s })).rejects.toThrow();
    });

    it('should clear the autoMine timer when removing a stopped network', async () => {
      jest.useFakeTimers();

      const { addNetwork, autoMine, remove } = store.getActions().network;
      await addNetwork(addNetworkArgs);
      const { id } = firstNetwork();

      await autoMine({ id, mode: AutoMineMode.Auto30s });

      jest.advanceTimersByTime(30000);
      expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(1);
      await remove(id);
      jest.advanceTimersByTime(60000);

      expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(1);
      expect(store.getState().network.autoMiners[id]).toBeUndefined();

      jest.useRealTimers();
    });

    it('should fail to mineBlock blocks with an invalid id', async () => {
      const { mineBlock } = store.getActions().network;
      await expect(mineBlock({ id: 10 })).rejects.toThrow();
    });

    it('should fail to rename node with an invalid id', async () => {
      const { addNetwork, renameNode } = store.getActions().network;
      addNetwork(addNetworkArgs);
      const node = {
        ...firstNetwork().nodes.lightning[0],
        networkId: 999,
      };
      await expect(renameNode({ node, newName: 'asdf' })).rejects.toThrow(
        "Network with the id '999' was not found.",
      );
    });
  });
});
