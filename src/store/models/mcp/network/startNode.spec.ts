import { createStore } from 'easy-peasy';
import { Status } from 'shared/types';
import { bitcoinServiceMock, createMockRootModel, injections } from 'utils/tests';
import { NODE_STARTUP_TIMEOUT } from '../helpers';

describe('MCP model > startNode', () => {
  const rootModel = createMockRootModel();

  // initialize store for type inference
  let store = createStore(rootModel, { injections });

  beforeEach(() => {
    // reset the store before each test run
    store = createStore(rootModel, { injections });
    jest.clearAllMocks();
  });

  it('should start a Bitcoin node', async () => {
    const toggleNodeSpy = jest.spyOn(store.getActions().network, 'toggleNode');
    toggleNodeSpy.mockImplementation(async node => {
      // Simulate the toggleNode behavior by changing the node status
      const network = store
        .getState()
        .network.networks.find(n => n.id === node.networkId);
      if (network) {
        const foundNode = [
          ...network.nodes.bitcoin,
          ...network.nodes.lightning,
          ...network.nodes.tap,
        ].find(n => n.name === node.name);
        if (
          foundNode &&
          (foundNode.status === Status.Stopped || foundNode.status === Status.Error)
        ) {
          foundNode.status = Status.Started;
        }
      }
    });

    // Create a network with 1 Bitcoin node
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 0,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    const network = store.getState().network.networks[0];
    const nodeName = network.nodes.bitcoin[0].name;

    const result = await store.getActions().mcp.startNode({
      networkId: network.id,
      nodeName,
    });

    expect(result.success).toBe(true);
    expect(result.message).toBe(`Node "${nodeName}" started successfully`);
    expect(result.networkId).toBe(network.id);
    expect(result.nodeName).toBe(nodeName);
    expect(result.nodeStatus).toBe(Status.Started);
    expect(toggleNodeSpy).toHaveBeenCalledTimes(1);

    toggleNodeSpy.mockRestore();
  });

  it('should start a Lightning node', async () => {
    const toggleNodeSpy = jest.spyOn(store.getActions().network, 'toggleNode');
    toggleNodeSpy.mockImplementation(async node => {
      // Simulate the toggleNode behavior by changing the node status
      const network = store
        .getState()
        .network.networks.find(n => n.id === node.networkId);
      if (network) {
        const foundNode = [
          ...network.nodes.bitcoin,
          ...network.nodes.lightning,
          ...network.nodes.tap,
        ].find(n => n.name === node.name);
        if (
          foundNode &&
          (foundNode.status === Status.Stopped || foundNode.status === Status.Error)
        ) {
          foundNode.status = Status.Started;
        }
      }
    });

    // Create a network with 1 Lightning node
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 1,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    const network = store.getState().network.networks[0];
    const nodeName = network.nodes.lightning[0].name;

    const result = await store.getActions().mcp.startNode({
      networkId: network.id,
      nodeName,
    });

    expect(result.success).toBe(true);
    expect(result.message).toBe(`Node "${nodeName}" started successfully`);
    expect(result.networkId).toBe(network.id);
    expect(result.nodeName).toBe(nodeName);
    expect(result.nodeStatus).toBe(Status.Started);
    expect(toggleNodeSpy).toHaveBeenCalledTimes(1);

    toggleNodeSpy.mockRestore();
  });

  it('should start a Tap node', async () => {
    const toggleNodeSpy = jest.spyOn(store.getActions().network, 'toggleNode');
    toggleNodeSpy.mockImplementation(async node => {
      // Simulate the toggleNode behavior by changing the node status
      const network = store
        .getState()
        .network.networks.find(n => n.id === node.networkId);
      if (network) {
        const foundNode = [
          ...network.nodes.bitcoin,
          ...network.nodes.lightning,
          ...network.nodes.tap,
        ].find(n => n.name === node.name);
        if (
          foundNode &&
          (foundNode.status === Status.Stopped || foundNode.status === Status.Error)
        ) {
          foundNode.status = Status.Started;
        }
      }
    });

    // Create a network with 1 Tap node (requires LND node too)
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 1,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 1,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    const network = store.getState().network.networks[0];
    const nodeName = network.nodes.tap[0].name;

    const result = await store.getActions().mcp.startNode({
      networkId: network.id,
      nodeName,
    });

    expect(result.success).toBe(true);
    expect(result.message).toBe(`Node "${nodeName}" started successfully`);
    expect(result.networkId).toBe(network.id);
    expect(result.nodeName).toBe(nodeName);
    expect(result.nodeStatus).toBe(Status.Started);
    expect(toggleNodeSpy).toHaveBeenCalledTimes(1);

    toggleNodeSpy.mockRestore();
  });

  it('should start a node that is in Error state', async () => {
    const toggleNodeSpy = jest.spyOn(store.getActions().network, 'toggleNode');
    toggleNodeSpy.mockImplementation(async node => {
      // Simulate the toggleNode behavior by changing the node status
      const network = store
        .getState()
        .network.networks.find(n => n.id === node.networkId);
      if (network) {
        const foundNode = [
          ...network.nodes.bitcoin,
          ...network.nodes.lightning,
          ...network.nodes.tap,
        ].find(n => n.name === node.name);
        if (
          foundNode &&
          (foundNode.status === Status.Stopped || foundNode.status === Status.Error)
        ) {
          foundNode.status = Status.Started;
        }
      }
    });

    // Create a network with 1 Bitcoin node
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 0,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    // Change node status to Error
    const network = store.getState().network.networks[0];
    network.nodes.bitcoin[0].status = Status.Error;
    const nodeName = network.nodes.bitcoin[0].name;

    const result = await store.getActions().mcp.startNode({
      networkId: network.id,
      nodeName,
    });

    expect(result.success).toBe(true);
    expect(result.message).toBe(`Node "${nodeName}" started successfully`);
    expect(toggleNodeSpy).toHaveBeenCalledTimes(1);

    toggleNodeSpy.mockRestore();
  });

  it('should throw error when networkId is not provided', async () => {
    await expect(store.getActions().mcp.startNode({} as any)).rejects.toThrow(
      'Network ID is required',
    );
  });

  it('should throw error when nodeName is not provided', async () => {
    await expect(
      store.getActions().mcp.startNode({
        networkId: 1,
      } as any),
    ).rejects.toThrow('Node name is required');
  });

  it('should throw error when network does not exist', async () => {
    await expect(
      store.getActions().mcp.startNode({
        networkId: 999,
        nodeName: 'alice-lnd',
      }),
    ).rejects.toThrow("Network with the id '999' was not found.");
  });

  it('should throw error when node does not exist', async () => {
    // Create a network first
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 0,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    const network = store.getState().network.networks[0];

    await expect(
      store.getActions().mcp.startNode({
        networkId: network.id,
        nodeName: 'nonexistent-node',
      }),
    ).rejects.toThrow('Node "nonexistent-node" not found in network "test-network"');
  });

  it('should throw error when node is already started', async () => {
    // Create a network first
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 0,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    // Change node status to Started
    const network = store.getState().network.networks[0];
    network.nodes.bitcoin[0].status = Status.Started;
    const nodeName = network.nodes.bitcoin[0].name;

    await expect(
      store.getActions().mcp.startNode({
        networkId: network.id,
        nodeName,
      }),
    ).rejects.toThrow(
      `Cannot start node "${nodeName}". Node is currently Started. Only Stopped or Error nodes can be started.`,
    );
  });

  it('should throw error when node is starting', async () => {
    // Create a network first
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 0,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    // Change node status to Starting
    const network = store.getState().network.networks[0];
    network.nodes.bitcoin[0].status = Status.Starting;
    const nodeName = network.nodes.bitcoin[0].name;

    await expect(
      store.getActions().mcp.startNode({
        networkId: network.id,
        nodeName,
      }),
    ).rejects.toThrow(
      `Cannot start node "${nodeName}". Node is currently Starting. Only Stopped or Error nodes can be started.`,
    );
  });

  it('should throw error when node is stopping', async () => {
    // Create a network first
    await store.getActions().network.addNetwork({
      name: 'test-network',
      description: 'Test',
      lndNodes: 0,
      clightningNodes: 0,
      eclairNodes: 0,
      bitcoindNodes: 1,
      tapdNodes: 0,
      litdNodes: 0,
      customNodes: {},
      manualMineCount: 6,
    });

    // Change node status to Stopping
    const network = store.getState().network.networks[0];
    network.nodes.bitcoin[0].status = Status.Stopping;
    const nodeName = network.nodes.bitcoin[0].name;

    await expect(
      store.getActions().mcp.startNode({
        networkId: network.id,
        nodeName,
      }),
    ).rejects.toThrow(
      `Cannot start node "${nodeName}". Node is currently Stopping. Only Stopped or Error nodes can be started.`,
    );
  });

  describe('async startup status', () => {
    const setup = async () => {
      await store.getActions().network.addNetwork({
        name: 'test-network',
        description: 'Test',
        lndNodes: 0,
        clightningNodes: 0,
        eclairNodes: 0,
        bitcoindNodes: 1,
        tapdNodes: 0,
        litdNodes: 0,
        customNodes: {},
        manualMineCount: 6,
      });

      const network = store.getState().network.networks[0];
      return { networkId: network.id, nodeName: network.nodes.bitcoin[0].name };
    };

    const getNode = (networkId: number, nodeName: string) => {
      const network = store.getState().network.networks.find(n => n.id === networkId);
      return [
        ...network!.nodes.bitcoin,
        ...network!.nodes.lightning,
        ...network!.nodes.tap,
      ].find(n => n.name === nodeName)!;
    };

    it('should reject with errorMsg when node become Error', async () => {
      const { networkId, nodeName } = await setup();

      const spy = jest.spyOn(store.getActions().network, 'toggleNode');
      spy.mockImplementation(async node => {
        getNode(node.networkId, node.name).status = Status.Starting;
        setTimeout(() => {
          const updated = getNode(node.networkId, node.name);
          updated.status = Status.Error;
          updated.errorMsg = 'container exited';
        }, 25);
      });

      await expect(
        store.getActions().mcp.startNode({ networkId, nodeName }),
      ).rejects.toThrow(`Failed to start node "${nodeName}": container exited`);

      spy.mockRestore();
    });

    it('should return Locked status with locked message', async () => {
      const { networkId, nodeName } = await setup();

      const spy = jest.spyOn(store.getActions().network, 'toggleNode');

      spy.mockImplementation(async node => {
        getNode(node.networkId, node.name).status = Status.Locked;
      });

      const result = await store.getActions().mcp.startNode({ networkId, nodeName });

      expect(result.success).toBe(true);
      expect(result.nodeStatus).toBe(Status.Locked);
      expect(result.message).toBe(
        `Node "${nodeName}" started but its wallet is locked. Unlock or initialize the wallet before using the node.`,
      );

      spy.mockRestore();
    });

    it('should throw when the node ends in a terminal status other than Started', async () => {
      const { networkId, nodeName } = await setup();

      const spy = jest.spyOn(store.getActions().network, 'toggleNode');
      spy.mockImplementation(async node => {
        getNode(node.networkId, node.name).status = Status.Stopped;
      });

      await expect(
        store.getActions().mcp.startNode({ networkId, nodeName }),
      ).rejects.toThrow(`Node "${nodeName}" did not start. Current status is : Stopped`);

      spy.mockRestore();
    });

    it('should reject without a suffix when the node becomes Error without errorMsg', async () => {
      const { networkId, nodeName } = await setup();

      const spy = jest.spyOn(store.getActions().network, 'toggleNode');
      spy.mockImplementation(async node => {
        getNode(node.networkId, node.name).status = Status.Error;
      });

      await expect(
        store.getActions().mcp.startNode({ networkId, nodeName }),
      ).rejects.toThrow(new RegExp(`^Failed to start node "${nodeName}"$`));

      spy.mockRestore();
    });

    it('should reject when startup status never settles', async () => {
      const { networkId, nodeName } = await setup();

      const toggleSpy = jest.spyOn(store.getActions().network, 'toggleNode');
      const NowSpy = jest.spyOn(Date, 'now');

      toggleSpy.mockImplementation(async node => {
        getNode(node.networkId, node.name).status = Status.Starting;
      });

      // Compute the deadline then compare to the current time
      NowSpy.mockReturnValueOnce(0).mockReturnValue(NODE_STARTUP_TIMEOUT + 1);

      await expect(
        store.getActions().mcp.startNode({ networkId, nodeName }),
      ).rejects.toThrow(
        `Timed out waiting for node "${nodeName}" to start. Last status was Starting`,
      );

      NowSpy.mockRestore();
      toggleSpy.mockRestore();
    });

    it('should not report success until the bitcoin wallet is created', async () => {
      await store.getActions().network.addNetwork({
        name: 'test-network',
        description: 'Test',
        lndNodes: 0,
        clightningNodes: 0,
        eclairNodes: 0,
        bitcoindNodes: 1,
        tapdNodes: 0,
        litdNodes: 0,
        customNodes: {},
        manualMineCount: 6,
      });

      const network = store.getState().network.networks[0];
      const nodeName = network.nodes.bitcoin[0].name;

      let finishWallet!: () => void;
      const walletReady = new Promise<void>(resolve => (finishWallet = resolve));

      bitcoinServiceMock.waitUntilOnline.mockResolvedValue();
      bitcoinServiceMock.connectPeers.mockResolvedValue();
      bitcoinServiceMock.createDefaultWallet.mockReturnValue(walletReady);

      let settled = false;
      const resultPromise = store
        .getActions()
        .mcp.startNode({ networkId: network.id, nodeName })
        .then(result => {
          settled = true;
          return result;
        });

      await new Promise(resolve => setTimeout(resolve, 50));
      expect(settled).toBe(false);
      expect(store.getState().network.networks[0].nodes.bitcoin[0].status).toBe(
        Status.Starting,
      );

      finishWallet();
      const result = await resultPromise;
      expect(result.success).toBe(true);
      expect(result.nodeStatus).toBe(Status.Started);
    });
  });
});
