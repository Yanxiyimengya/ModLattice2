// Entity previews keep +Y up and put Bedrock north (-Z) towards the camera.
// In native model coordinates pitch, yaw and roll act as (-X,+Y,-Z).
// Conjugating by diag(1,1,-1) negates the first two axial components. The
// resulting ordered X, then Y, then Z rotation is Three's intrinsic ZYX.
const rad = Math.PI / 180;
export const entityRadians = [rad, -rad, -rad] as const;
