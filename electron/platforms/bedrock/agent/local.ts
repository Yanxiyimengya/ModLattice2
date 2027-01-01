import { commandTool as command } from '../../../agent/local/command';
import { externalTool as external } from '../../../agent/local/external';
import { projectText, externalText } from './content';

export const commandTool = command.bind(undefined, projectText, ' Use project_image for supported images.');
export const externalTool = external.bind(undefined, externalText);
