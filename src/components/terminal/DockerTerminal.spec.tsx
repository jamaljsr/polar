import React from 'react';
import { Route } from 'react-router-dom';
import { clipboard } from 'electron';
import { getDocker } from 'lib/docker/dockerService';
import { renderWithProviders } from 'utils/tests';
import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import DockerTerminal from './DockerTerminal';

jest.mock('xterm', () => ({
  Terminal: jest.fn(),
}));

jest.mock('xterm-addon-fit', () => ({
  FitAddon: jest.fn(),
}));

jest.mock('lib/docker/dockerService', () => ({
  getDocker: jest.fn(),
}));

describe('DockerTerminal keyboard shortcuts', () => {
  const readTextMock = clipboard.readText as jest.Mock;
  const writeTextMock = clipboard.writeText as jest.Mock;
  const terminalMock = Terminal as unknown as jest.Mock;
  const fitAddonMock = FitAddon as unknown as jest.Mock;
  const getDockerMock = getDocker as jest.Mock;

  let mockPaste: jest.Mock;
  let mockGetSelection: jest.Mock;
  let mockFit: jest.Mock;
  let mockTerminalOptions: { fontSize: number };

  beforeEach(() => {
    mockPaste = jest.fn();
    mockGetSelection = jest.fn();
    mockFit = jest.fn();

    terminalMock.mockImplementation(opts => {
      mockTerminalOptions = { ...opts };
      return {
        options: mockTerminalOptions,
        paste: mockPaste,
        getSelection: mockGetSelection,
        open: jest.fn(),
        writeln: jest.fn(),
        loadAddon: jest.fn(),
        dispose: jest.fn(),
        focus: jest.fn(),
        cols: 80,
        rows: 24,
      };
    });

    fitAddonMock.mockImplementation(() => ({
      fit: mockFit,
    }));

    getDockerMock.mockResolvedValue({
      listContainers: jest.fn().mockResolvedValue([]),
    });
  });

  const renderTerminal = () =>
    renderWithProviders(
      <Route path="/terminal/:type/:name">
        <DockerTerminal />
      </Route>,
      { route: '/terminal/bitcoind/polar-n1-backend1' },
    );

  it('pastes clipboard text once on Ctrl+Shift+V and prevents Chromium default paste', () => {
    readTextMock.mockReturnValue('echo hi');
    renderTerminal();

    const keydownEvent = new KeyboardEvent('keydown', {
      key: 'V',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    const allowedDefault = window.dispatchEvent(keydownEvent);

    // Simulate Chromium/Electron default PasteAndMatchStyle only if keydown was not canceled
    if (allowedDefault && !keydownEvent.defaultPrevented) {
      mockPaste('echo hi');
    }

    const keyupEvent = new KeyboardEvent('keyup', {
      key: 'V',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(keyupEvent);

    expect(keydownEvent.defaultPrevented).toBe(true);
    expect(mockPaste).toHaveBeenCalledTimes(1);
    expect(mockPaste).toHaveBeenCalledWith('echo hi');
  });

  it('ignores repeated keydown events while holding Ctrl+Shift+V', () => {
    readTextMock.mockReturnValue('echo hi');
    renderTerminal();

    const repeatEvent = new KeyboardEvent('keydown', {
      key: 'v',
      ctrlKey: true,
      shiftKey: true,
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(repeatEvent);

    expect(repeatEvent.defaultPrevented).toBe(true);
    expect(mockPaste).not.toHaveBeenCalled();
  });

  it('copies selected terminal text on Ctrl+Shift+C', () => {
    mockGetSelection.mockReturnValue('lncli getinfo');
    renderTerminal();

    const keydownEvent = new KeyboardEvent('keydown', {
      key: 'C',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(keydownEvent);

    expect(keydownEvent.defaultPrevented).toBe(true);
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock).toHaveBeenCalledWith('lncli getinfo');
  });

  it('adjusts and resets terminal font size on Ctrl+=, Ctrl+-, and Ctrl+0', () => {
    renderTerminal();

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '=',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(mockTerminalOptions.fontSize).toBe(13);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '-',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(mockTerminalOptions.fontSize).toBe(12);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '+',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(mockTerminalOptions.fontSize).toBe(13);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '0',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(mockTerminalOptions.fontSize).toBe(12);
  });
});
