const channels = {
  // general app channels
  appInfo: 'app-info',
  saveDialog: 'save-dialog',
  terminalMenu: 'terminal-menu',
  openWindow: 'open-window',
  clearCache: 'clear-cache',
  http: 'http',
  zip: 'zip',
  unzip: 'unzip',
  // MCP channels
  mcpExecuteTool: 'mcp-execute-tool',
  mcpToolDefinitions: 'mcp-tool-definitions',
  // LND proxy channels
  getInfo: 'get-info',
  walletBalance: 'wallet-balance',
  newAddress: 'new-address',
  listPeers: 'list-peers',
  connectPeer: 'connect-peer',
  openChannel: 'open-channel',
  closeChannel: 'close-channel',
  listChannels: 'list-channels',
  pendingChannels: 'pending-channels',
  getChanInfo: 'get-chan-info',
  createInvoice: 'create-invoice',
  payInvoice: 'pay-invoice',
  decodeInvoice: 'decode-invoice',
  setupListener: 'setup-listener',
  removeListener: 'remove-listener',
  subscribeChannelEvents: 'subscribe-channel-events',
  getState: 'get-state',
  genSeed: 'gen-seed',
  initWallet: 'init-wallet',
  unlockWallet: 'unlock-wallet',
  // tapd proxy channels
  tapd: {
    listAssets: 'tapd-list-assets',
    listBalances: 'tapd-list-balances',
    mintAsset: 'tapd-mint-asset',
    finalizeBatch: 'tapd-finalize-batch',
    newAddress: 'tapd-new-address',
    sendAsset: 'tapd-send-asset',
    decodeAddress: 'tapd-decode-address',
    assetRoots: 'tapd-asset-roots',
    assetLeaves: 'tapd-asset-leaves',
    syncUniverse: 'tapd-sync-universe',
    fundChannel: 'tapd-fund-channel',
    addInvoice: 'tapd-add-invoice',
    sendPayment: 'tapd-send-payment',
  },
  // litd proxy channels
  litd: {
    status: 'litd-status',
    listSessions: 'litd-list-sessions',
    addSession: 'litd-add-session',
    revokeSession: 'litd-revoke-session',
  },
};

export default {
  ...channels,
  redacted: [channels.genSeed, channels.initWallet, channels.unlockWallet],
};
