declare const __WORKFLOW_HOST__: boolean;
export const workflowHost = typeof __WORKFLOW_HOST__ !== 'undefined' && __WORKFLOW_HOST__;
export const projectName = workflowHost ? 'webkernel-workflows' : 'oai-ads-workflow';
