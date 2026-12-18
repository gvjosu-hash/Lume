/**
 * Renderizador 2D de respaldo (Canvas 2D) para navegadores sin WebGL2 o si el
 * modelo de IA no está disponible: zoom/paneo tipo Ken Burns.
 */
import type { CameraState, SceneEffects } from './parallaxRenderer';

export class FlatRenderer {
  private ctx: CanvasRenderingContext2D;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private image: CanvasImageSource,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('No se pudo crear el contexto de dibujo.');
    ctx.imageSmoothingQuality = 'high';
    this.ctx = ctx;
  }

  render(cam: CameraState, fx: SceneEffects) {
    const { ctx } = this;
    const { width: w, height: h } = this.canvas;
    const scale = cam.zoom * (1 + cam.dolly * 0.3) * (1 + fx.breathe * 0.5);
    const sway = fx.wind ? Math.sin(fx.time * 2.4) * fx.wind * 2 : 0;

    ctx.save();
    ctx.fillStyle = '#0F0F11';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2 + cam.tx * 0.5 * w, h / 2 + cam.ty * 0.5 * h);
    ctx.rotate(sway);
    ctx.scale(scale * (1 + Math.abs(sway) * 4), scale * (1 + Math.abs(sway) * 4));
    ctx.drawImage(this.image, -w / 2, -h / 2, w, h);
    ctx.restore();

    if (fx.warmth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = fx.warmth;
      ctx.fillStyle = '#E5A93B';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
    const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    v.addColorStop(0, 'rgba(15,15,17,0)');
    v.addColorStop(1, 'rgba(15,15,17,0.35)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, w, h);
  }

  dispose() {}
}
