import { mountWorkflow } from '@product/workflow-ui';
import { registerWorkflowRenderer } from './standalone/workspace';

registerWorkflowRenderer(mountWorkflow);
