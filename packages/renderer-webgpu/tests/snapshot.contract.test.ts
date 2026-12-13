import { expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('resumes loaded attachments after depth-only and scaled color snapshots in one submission', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const encoder = device.createCommandEncoder;
  const actions: string[] = [];
  device.createCommandEncoder = () => {
    const enc = encoder(),
      begin = enc.beginRenderPass,
      copy = enc.copyTextureToTexture;
    enc.beginRenderPass = (d) => {
      actions.push(
        (d.colorAttachments[0]?.loadOp ?? 'none') +
          '/' +
          (d.depthStencilAttachment?.depthLoadOp ?? 'none'),
      );
      return begin(d);
    };
    enc.copyTextureToTexture = (from, to, size) => {
      expect(from.texture).not.toBe(to.texture);
      expect(size).toEqual({ width: 320, height: 180 });
      actions.push('copy');
      copy(from, to, size);
    };
    return enc;
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const viewport = computeViewportMetrics(
    { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
  const src = backend.createFramebuffer({ id: 'src', width: 320, height: 180, depthTexture: true });
  const full = backend.createFramebuffer({
    id: 'depth',
    width: 320,
    height: 180,
    depthTexture: true,
  });
  const half = backend.createFramebuffer({
    id: 'half',
    width: 160,
    height: 90,
    depthAttachment: false,
  });
  backend.bindFramebuffer(src);
  backend.beginFrame(viewport, { clearDepth: true, clearColor: true });
  backend.copyFramebuffer(src, full, { color: false, depth: true });
  backend.copyFramebuffer(src, half, { color: true, depth: true });
  backend.copyFramebuffer(src, src, { color: true });
  expect(spy.submittedCmdBuffers).toBe(0);
  backend.endFrame();
  expect(spy.submittedCmdBuffers).toBe(1);
  expect(actions).toEqual(['clear/clear', 'copy', 'load/load', 'clear/none', 'load/load']);
  expect(backend.submittedFramebufferCopies).toBe(2);
  backend.dispose();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});
