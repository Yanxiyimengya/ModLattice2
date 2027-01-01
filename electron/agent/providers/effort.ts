export {cleanControl,directoryControls,effortLevels,levels,manualLevels,switchOverride,
  type Effort,type ThinkingControl} from '../../model-capabilities/controls';

// Only the encrypted checkpoint for an unfinished tool turn needs this.
// Never project it into a Report, transcript, audit event or another task.
export interface Continuation {
  call: string;
  chat?: string;
  encrypted?: { id: string; encrypted_content: string }[];
  blocks?: ({ type: 'thinking'; thinking: string; signature: string } |
            { type: 'redacted_thinking'; data: string })[];
}
