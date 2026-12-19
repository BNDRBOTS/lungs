export interface Uniforms {
  uTime: { value: number };
  uBreath: { value: number };
  uAudio: { value: number };
}

/** shared state between React and the WebGL experience */
export interface Bus {
  /** raw scroll progress 0..1 (set by React) */
  target: number;
  /** smoothed progress 0..1 (set by experience) */
  progress: number;
  /** current "audio" energy 0..1 */
  level: number;
  breath: number;
  speed: number;
  ready: boolean;
  bins: number[];
  px: number;
  py: number;
}
