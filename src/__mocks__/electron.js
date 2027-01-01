module.exports = {
  ipcRenderer: {
    sendSync: jest.fn(() => ({
      home: 'ELECTRON_PATH[home]',
      userData: 'ELECTRON_PATH[userData]',
      locale: 'en-US',
      dockerEnv: {},
    })),
    invoke: jest.fn(),
    once: jest.fn(),
    send: jest.fn(),
    on: jest.fn(),
    removeAllListeners: jest.fn(),
  },
  shell: {
    openExternal: jest.fn(),
  },
};
