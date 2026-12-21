import { info } from 'electron-log';
import { thunk } from 'easy-peasy';
import { Status } from 'shared/types';
import { RootModel } from 'store/models';
import {
  findNode,
  validateNetworkId,
  validateRequired,
  waitForNodeStatus,
} from 'store/models/mcp/helpers';
import { McpToolDefinition } from 'store/models/mcp/types';
import { StoreInjections } from 'types';

/** The arguments for the start_node tool */
export interface StartNodeArgs {
  networkId: number;
  nodeName: string;
}

/** The result of the start_node tool */
export interface StartNodeResult {
  success: boolean;
  message: string;
  networkId: number;
  nodeName: string;
  nodeStatus: Status;
}

/** The definition of the start_node tool which will be provided to the LLM */
export const startNodeDefinition: McpToolDefinition = {
  name: 'start_node',
  description:
    'Starts a specific node in a Polar network. The node must be in Stopped or Error state. ' +
    'Supports Bitcoin Core, Lightning Network, and Taproot Assets daemon nodes.',
  inputSchema: {
    type: 'object',
    properties: {
      networkId: {
        type: 'number',
        description: 'ID of the network containing the node',
      },
      nodeName: {
        type: 'string',
        description: 'Name of the node to start',
      },
    },
    required: ['networkId', 'nodeName'],
  },
};

/** The implementation for the start_node tool */
export const startNodeTool = thunk<
  Record<string, never>,
  StartNodeArgs,
  StoreInjections,
  RootModel,
  Promise<StartNodeResult>
>(async (actions, args, { getStoreState, getStoreActions }): Promise<StartNodeResult> => {
  // Validate required parameters
  validateNetworkId(args.networkId);
  validateRequired(args.nodeName, 'Node name');

  info('MCP: Starting node:', args);

  // Find the network (networkById throws if not found)
  const network = getStoreState().network.networkById(args.networkId);

  // Find the node by name in any node type (bitcoin, lightning, tap)
  const node = findNode(network, args.nodeName);

  // Check if node can be started
  if (node.status !== Status.Stopped && node.status !== Status.Error) {
    throw new Error(
      `Cannot start node "${args.nodeName}". Node is currently ${Status[node.status]}. ` +
        'Only Stopped or Error nodes can be started.',
    );
  }

  // Start the node using toggleNode
  await getStoreActions().network.toggleNode(node);

  // wait until monitorStartup finishes udpating the node status

  const getUpdatedNode = () =>
    findNode(getStoreState().network.networkById(args.networkId), args.nodeName);

  const updatedNode = await waitForNodeStatus(getUpdatedNode, args.nodeName);

  if (updatedNode.status === Status.Error) {
    throw new Error(
      `Failed to start node "${args.nodeName}"` +
        (updatedNode.errorMsg ? `: ${updatedNode.errorMsg}` : ''),
    );
  }

  if (updatedNode.status === Status.Locked) {
    return {
      success: true,
      message: `Node "${args.nodeName}" started but its wallet is locked. Unlock or initialize the wallet before using the node.`,
      networkId: args.networkId,
      nodeName: args.nodeName,
      nodeStatus: updatedNode.status,
    };
  }

  if (updatedNode.status !== Status.Started) {
    throw new Error(
      `Node "${args.nodeName}" did not start. Current status is : ${
        Status[updatedNode.status]
      }`,
    );
  }

  return {
    success: true,
    message: `Node "${args.nodeName}" started successfully`,
    networkId: args.networkId,
    nodeName: args.nodeName,
    nodeStatus: updatedNode.status,
  };
});
