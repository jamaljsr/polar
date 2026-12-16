import { createStore } from 'easy-peasy';
import { Status } from 'shared/types';
import { AutoMineMode } from 'types';
import { bitcoinServiceMock, createMockRootModel, injections } from 'utils/tests';

describe('MCP model > setAutoMineMode', () => {
  const rootModel = createMockRootModel();

  // initialize store for type inference
  let store = createStore(rootModel, { injections });

  beforeEach(() => {
    // reset the store before each test run
    store = createStore(rootModel, { injections });
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should set auto-mine mode to Off successfully', async () => {
    // Create a network first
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
    const result = await store.getActions().mcp.setAutoMineMode({
      networkId: network.id,
      mode: AutoMineMode.AutoOff,
    });

    expect(result.success).toBe(true);
    expect(result.message).toContain('Off');
    expect(result.message).toContain('test-network');
    expect(result.networkId).toBe(network.id);
    expect(result.mode).toBe(AutoMineMode.AutoOff);
  });

  it('should set auto-mine mode to Every 30 seconds successfully', async () => {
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
    store.getActions().network.setStatus({ id: network.id, status: Status.Started });
    const result = await store.getActions().mcp.setAutoMineMode({
      networkId: network.id,
      mode: AutoMineMode.Auto30s,
    });

    expect(result.success).toBe(true);
    expect(result.message).toContain('Every 30 seconds');
    expect(result.mode).toBe(AutoMineMode.Auto30s);
  });

  it('should set auto-mine mode to Every 1 minute successfully', async () => {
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
    store.getActions().network.setStatus({ id: network.id, status: Status.Started });
    const result = await store.getActions().mcp.setAutoMineMode({
      networkId: network.id,
      mode: AutoMineMode.Auto1m,
    });

    expect(result.success).toBe(true);
    expect(result.message).toContain('Every 1 minute');
    expect(result.mode).toBe(AutoMineMode.Auto1m);
  });

  it('should set auto-mine mode to Every 5 minutes successfully', async () => {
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
    store.getActions().network.setStatus({ id: network.id, status: Status.Started });
    const result = await store.getActions().mcp.setAutoMineMode({
      networkId: network.id,
      mode: AutoMineMode.Auto5m,
    });

    expect(result.success).toBe(true);
    expect(result.message).toContain('Every 5 minutes');
    expect(result.mode).toBe(AutoMineMode.Auto5m);
  });

  it('should set auto-mine mode to Every 10 minutes successfully', async () => {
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
    store.getActions().network.setStatus({ id: network.id, status: Status.Started });
    const result = await store.getActions().mcp.setAutoMineMode({
      networkId: network.id,
      mode: AutoMineMode.Auto10m,
    });

    expect(result.success).toBe(true);
    expect(result.message).toContain('Every 10 minutes');
    expect(result.mode).toBe(AutoMineMode.Auto10m);
  });

  it('starts, changes and stops mining timer through the MCP tool', async () => {
    jest.useFakeTimers();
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

    const { id } = store.getState().network.networks[0];
    store.getActions().network.setStatus({ id, status: Status.Started });

    const { setAutoMineMode } = store.getActions().mcp;

    await setAutoMineMode({ networkId: id, mode: AutoMineMode.Auto30s });

    jest.advanceTimersByTime(30_000);

    expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(1);

    await setAutoMineMode({ networkId: id, mode: AutoMineMode.Auto1m });

    jest.advanceTimersByTime(30_000);
    expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(30_000);
    expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(2);

    await setAutoMineMode({ networkId: id, mode: AutoMineMode.AutoOff });

    jest.advanceTimersByTime(60_000);

    expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(2);
  });

  it('keeps mining off when AutoOff races with a pending enable', async () => {
    jest.useFakeTimers();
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

    const { id } = store.getState().network.networks[0];
    store.getActions().network.setStatus({ id, status: Status.Started });

    let releaseSave!: () => void;
    (injections.dockerService.saveNetworks as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          releaseSave = resolve;
        }),
    );

    const enable = store
      .getActions()
      .mcp.setAutoMineMode({ networkId: id, mode: AutoMineMode.Auto30s });
    expect(store.getState().network.networks[0].autoMineMode).toBe(AutoMineMode.Auto30s);

    const disable = store
      .getActions()
      .mcp.setAutoMineMode({ networkId: id, mode: AutoMineMode.AutoOff });
    expect(store.getState().network.networks[0].autoMineMode).toBe(AutoMineMode.AutoOff);

    releaseSave();

    await Promise.all([enable, disable]);

    const saveNetworkCalls = (injections.dockerService.saveNetworks as jest.Mock).mock
      .calls;
    const lastSavedNetwork = saveNetworkCalls[saveNetworkCalls.length - 1][0];
    expect(
      lastSavedNetwork.networks.find((network: any) => network.id === id).autoMineMode,
    ).toBe(AutoMineMode.AutoOff);
    expect(JSON.parse(JSON.stringify(lastSavedNetwork))).toEqual(lastSavedNetwork);

    jest.advanceTimersByTime(60000);
    expect(bitcoinServiceMock.mine).toHaveBeenCalledTimes(0);
    expect(store.getState().network.networks[0].autoMineMode).toBe(AutoMineMode.AutoOff);
    expect(store.getState().network.autoMiners[id].timer).toBeUndefined();

    jest.useRealTimers();
  });

  it('should save the autoMineMode', async () => {
    jest.useFakeTimers();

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

    const { id } = store.getState().network.networks[0];
    store.getActions().network.setStatus({ id, status: Status.Started });
    const saveNetworksMock = injections.dockerService.saveNetworks as jest.Mock;
    saveNetworksMock.mockClear();

    await store
      .getActions()
      .mcp.setAutoMineMode({ networkId: id, mode: AutoMineMode.Auto30s });

    const saved = saveNetworksMock.mock.calls[0][0];
    expect(saved.networks.find((network: any) => network.id === id).autoMineMode).toBe(
      AutoMineMode.Auto30s,
    );

    await store
      .getActions()
      .mcp.setAutoMineMode({ networkId: id, mode: AutoMineMode.AutoOff });

    jest.useRealTimers();
  });

  it('should save the mode when retrying after a failed save', async () => {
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

    const { id } = store.getState().network.networks[0];
    store.getActions().network.setStatus({ id, status: Status.Started });
    const { setAutoMineMode } = store.getActions().mcp;
    const saveNetworksMock = injections.dockerService.saveNetworks as jest.Mock;
    saveNetworksMock.mockClear();
    saveNetworksMock.mockRejectedValueOnce(new Error('disk full'));

    const args = { networkId: id, mode: AutoMineMode.Auto30s };
    await expect(setAutoMineMode(args)).rejects.toThrow('disk full');
    const { timer } = store.getState().network.autoMiners[id];

    const result = await setAutoMineMode(args);

    expect(result.success).toBe(true);
    expect(saveNetworksMock).toHaveBeenCalledTimes(2);
    expect(saveNetworksMock.mock.calls[1][0].networks[0].autoMineMode).toBe(
      AutoMineMode.Auto30s,
    );
    // the running timer is not restarted by the retry
    expect(store.getState().network.autoMiners[id].timer).toBe(timer);

    await setAutoMineMode({ networkId: id, mode: AutoMineMode.AutoOff });
  });

  it('should throw error when enabling on a network that is not started', async () => {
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

    const { id } = store.getState().network.networks[0];

    await expect(
      store
        .getActions()
        .mcp.setAutoMineMode({ networkId: id, mode: AutoMineMode.Auto30s }),
    ).rejects.toThrow('is currently Stopped. It must be Started.');

    const { networks, autoMiners } = store.getState().network;
    expect(networks[0].autoMineMode).toBe(AutoMineMode.AutoOff);
    expect(autoMiners[id]).toBeUndefined();
  });

  it('should throw error when networkId is missing', async () => {
    await expect(
      store.getActions().mcp.setAutoMineMode({ mode: AutoMineMode.AutoOff } as any),
    ).rejects.toThrow('Network ID is required');
  });

  it('should throw error when mode is missing', async () => {
    await expect(
      store.getActions().mcp.setAutoMineMode({ networkId: 1 } as any),
    ).rejects.toThrow('Mode is required');
  });

  it('should throw error when mode is invalid', async () => {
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
    await expect(
      store.getActions().mcp.setAutoMineMode({
        networkId: network.id,
        mode: 999 as AutoMineMode, // Invalid mode
      }),
    ).rejects.toThrow('Invalid mode: 999');
  });

  it('should throw error when network does not exist', async () => {
    await expect(
      store.getActions().mcp.setAutoMineMode({
        networkId: 9999,
        mode: AutoMineMode.AutoOff,
      }),
    ).rejects.toThrow("Network with the id '9999' was not found");
  });
});
