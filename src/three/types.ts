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
  /** smoothed pointer parallax -1..1 (set by experience) */
  px: number;
  py: number;
  /** raw pointer parallax targets -1..1 (set by experience from pointermove) */
  tx: number;
  ty: number;
}
