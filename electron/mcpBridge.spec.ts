import { BrowserWindow, ipcMain } from 'electron';
import { EventEmitter } from 'events';
import { createServer } from 'http';
import { startMcpBridge } from './mcpBridge';

jest.mock('electron', () => ({
  ipcMain: new (jest.requireActual('events').EventEmitter)(),
}));
jest.mock('electron-is-dev', () => false);
jest.mock('http', () => ({ createServer: jest.fn() }));

describe('MCP bridge replies', () => {
  const send = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Date, 'now').mockReturnValue(1000);
    (createServer as jest.Mock).mockReturnValue({ listen: jest.fn(), on: jest.fn() });
    startMcpBridge({ webContents: { send } } as unknown as BrowserWindow);
  });

  afterEach(() => {
    ipcMain.removeAllListeners();
    jest.clearAllTimers();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  // Wait for the IPC send, leaving the HTTP response pending until the renderer replies.
  const request = async (implementation?: string) => {
    const [handle] = (createServer as jest.Mock).mock.calls[0];
    const method = implementation ? 'POST' : 'GET';
    const url = implementation ? '/api/mcp/execute' : '/api/mcp/tools';
    const req = Object.assign(new EventEmitter(), { method, url, headers: {} });
    const sent = new Promise<string>(resolve => {
      send.mockImplementationOnce((_, message) => resolve(message.responseChannel));
    });
    const response = new Promise(resolve => {
      handle(req, {
        setHeader: jest.fn(),
        writeHead: jest.fn(),
        end: (body: string) => resolve(JSON.parse(body)),
      });
      if (implementation) {
        const tool = 'get_default_node_command';
        req.emit('data', JSON.stringify({ tool, arguments: { implementation } }));
        req.emit('end');
      }
    });
    return { channel: await sent, response };
  };

  it('routes out-of-order replies for the same tool in one millisecond', async () => {
    const first = await request('bitcoind');
    const second = await request('LND');
    ipcMain.emit(second.channel, {}, { data: { implementation: 'LND' } });
    ipcMain.emit(first.channel, {}, { data: { implementation: 'bitcoind' } });
    expect(await Promise.all([first.response, second.response])).toEqual([
      { implementation: 'bitcoind' },
      { implementation: 'LND' },
    ]);
  });

  it('does not share errors between concurrent tool lists', async () => {
    const first = await request();
    const second = await request();
    ipcMain.emit(first.channel, {}, { error: 'not ready' });
    ipcMain.emit(second.channel, {}, { data: [] });
    expect(await first.response).toEqual({ error: 'not ready' });
    expect(await second.response).toEqual({ tools: [] });
  });

  it.each([
    ['tools', undefined, 'Failed to get tool definitions - timeout'],
    ['execute', 'LND', 'Tool execution timed out'],
  ])(
    'removes the reply listener when /api/mcp/%s times out',
    async (_, implementation, error) => {
      const { channel, response } = await request(implementation);
      expect(ipcMain.listenerCount(channel)).toBe(1);
      jest.runOnlyPendingTimers();
      expect(await response).toEqual({ error });
      expect(ipcMain.listenerCount(channel)).toBe(0);
    },
  );
});
