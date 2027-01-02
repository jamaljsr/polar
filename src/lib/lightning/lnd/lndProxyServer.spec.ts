import * as LND from '@lightningpolar/lnd-api';
import { readFile } from 'fs-extra';
import {
  clearLndProxyCache,
  initLndProxy,
} from '../../../../electron/lnd/lndProxyServer';

jest.mock('electron-log');
jest.mock('fs-extra', () => ({
  readFile: jest.fn(),
}));

type IpcHandler = (event: any, ...args: any[]) => Promise<void>;

describe('LndProxyServer openChannel', () => {
  const node = {
    name: 'Alice',
    networkId: 'regtest',
    ports: { grpc: 10009 },
    paths: { tlsCert: '/cert', adminMacaroon: '/macaroon' },
  } as any;

  let handlers: Record<string, IpcHandler>;
  let openChannelSync: jest.Mock;

  beforeEach(() => {
    clearLndProxyCache();
    (readFile as jest.Mock).mockResolvedValue(Buffer.from('deadbeef', 'hex'));
    openChannelSync = jest
      .fn()
      .mockResolvedValue({ fundingTxidStr: 'txid', outputIndex: 0 });
    jest.spyOn(LND.LndClient, 'create').mockReturnValue({
      lightning: { openChannelSync },
    } as any);
    handlers = {};
    const ipc = {
      on: jest.fn((channel: string, handler: IpcHandler) => {
        handlers[channel] = handler;
      }),
    };
    initLndProxy(ipc as any);
  });

  const openChannel = async (req: Record<string, any>) => {
    const event = { reply: jest.fn() };
    await handlers['lnd-open-channel-request'](event, { node, req });
    expect(openChannelSync).toHaveBeenCalledTimes(1);
    return openChannelSync.mock.calls[0][0];
  };

  it('should default the fee rate to 1 sat/vbyte', async () => {
    const sent = await openChannel({
      nodePubkeyString: 'xyz',
      localFundingAmount: '1000',
      private: false,
    });
    expect(sent).toEqual(
      expect.objectContaining({
        nodePubkeyString: 'xyz',
        localFundingAmount: '1000',
        private: false,
        satPerVbyte: '1',
      }),
    );
    expect(sent.satPerByte).toBeUndefined();
    expect('satPerByte' in sent).toBe(false);
  });

  it('should preserve an explicit satPerVbyte', async () => {
    const sent = await openChannel({ nodePubkeyString: 'xyz', satPerVbyte: '5' });
    expect(sent.satPerVbyte).toBe('5');
    expect(sent.satPerByte).toBeUndefined();
  });

  it('should migrate a legacy satPerByte to satPerVbyte', async () => {
    const sent = await openChannel({ nodePubkeyString: 'xyz', satPerByte: '3' });
    expect(sent.satPerVbyte).toBe('3');
    expect(sent.satPerByte).toBeUndefined();
    expect('satPerByte' in sent).toBe(false);
  });

  it('should prefer satPerVbyte when both fee rate fields are set', async () => {
    const sent = await openChannel({
      nodePubkeyString: 'xyz',
      satPerVbyte: '5',
      satPerByte: '3',
    });
    expect(sent.satPerVbyte).toBe('5');
    expect(sent.satPerByte).toBeUndefined();
  });
});
