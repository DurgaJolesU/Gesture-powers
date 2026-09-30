// camera.js: webcam permission, start/stop/flip and error messages. No AI logic here.

export class Camera {
  constructor(videoEl) {
    this.video = videoEl;
    this.stream = null;
    this.facingMode = 'user';
    this.onEnded = null;                 // called if the camera disappears (unplugged, revoked)
  }

  get isOn() { return !!this.stream; }

  /** Permission state without prompting: 'granted' | 'denied' | 'prompt' | 'unknown' */
  static async permission() {
    try { return (await navigator.permissions.query({ name: 'camera' })).state; } catch { return 'unknown'; }
  }

  /** Starts the camera; resolves with the real video size. */
  async start(facingMode = 'user') {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('Camera API unavailable'), { name: 'Insecure' });
    this.stop();
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const ideal = {                      // lower resolution on phones keeps FPS smooth
      facingMode: { ideal: facingMode },
      width: { ideal: mobile ? 640 : 1280 }, height: { ideal: mobile ? 480 : 720 },
      frameRate: { ideal: 30, max: 60 },
    };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: ideal });
    } catch (e) {
      if (e.name !== 'OverconstrainedError') throw e;          // odd cameras: retry with no constraints
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }
    this.facingMode = facingMode;
    this.stream.getVideoTracks()[0]?.addEventListener('ended', () => this.onEnded?.());
    this.video.srcObject = this.stream;
    if (this.video.readyState < 1) await new Promise((res) => (this.video.onloadedmetadata = res));
    await this.video.play();
    return { width: this.video.videoWidth, height: this.video.videoHeight };
  }

  /** Stops all tracks so the camera light turns off. */
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  /** Friendly error text for the status chip. */
  static describeError(e) {
    if (!window.isSecureContext) return 'Camera needs HTTPS or localhost';
    switch (e?.name) {
      case 'NotAllowedError':  return 'Camera blocked. Allow it in the address bar, then press Start';
      case 'NotFoundError':    return 'No camera found';
      case 'NotReadableError': return 'Camera is in use by another app';
      default: return e?.message || 'Camera failed to start';
    }
  }
}