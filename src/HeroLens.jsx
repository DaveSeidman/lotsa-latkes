import { useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  Color, DepthTexture, HalfFloatType, Mesh, OrthographicCamera, PlaneGeometry, Scene,
  ShaderMaterial, Vector2, WebGLRenderTarget,
} from 'three';

const fragmentShader = `
  #include <packing>
  uniform sampler2D image;
  uniform sampler2D depth;
  uniform vec2 pixel;
  uniform float cameraNear;
  uniform float cameraFar;
  uniform float cameraDistance;
  uniform float maxBlur;
  uniform float bloomStrength;
  uniform float bloomThreshold;
  uniform float overlayBlur;
  uniform float showDepthBlur;
  uniform float focusDepth;
  uniform float focusFalloff;
  uniform float grainStrength;
  uniform float grainTime;
  uniform bool renderBackdrop;
  varying vec2 vUv;

  float grainNoise(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float circleOfConfusion(vec2 uv) {
    float sampleDepth = texture2D(depth, uv).r;
    if (sampleDepth > 0.99997) return 1.0;
    float distance = -perspectiveDepthToViewZ(sampleDepth, cameraNear, cameraFar);
    float defocus = abs((distance - cameraDistance) - focusDepth);
    return smoothstep(0.0, focusFalloff, defocus);
  }

  vec3 lensColor(vec2 uv) {
    vec3 color = texture2D(image, uv).rgb;
    #if defined( TONE_MAPPING )
      color = toneMapping(color);
    #endif
    return color;
  }

  void main() {
    float blur = circleOfConfusion(vUv) * showDepthBlur;
    float radiusPixels = max(blur * maxBlur, overlayBlur);
    vec3 center = lensColor(vUv);
    bool background = texture2D(depth, vUv).r > 0.99997;
    bool emptyArea = false;
    if (radiusPixels > 0.7 && background) {
      vec2 step = pixel * radiusPixels;
      emptyArea = texture2D(depth, vUv + vec2(step.x, 0.0)).r > 0.99997
        && texture2D(depth, vUv - vec2(step.x, 0.0)).r > 0.99997
        && texture2D(depth, vUv + vec2(0.0, step.y)).r > 0.99997
        && texture2D(depth, vUv - vec2(0.0, step.y)).r > 0.99997;
    }
    if (radiusPixels > 0.7 && !emptyArea) {
      vec3 sum = center;
      float weights = 1.0;
      // Offset taps across two radii. Reject sharp foreground when gathering a far sample.
      for (int i = 0; i < 64; i++) {
        float n = float(i);
        float angle = n * 2.3999632;
        float radius = sqrt((n + 0.5) / 64.0);
        vec2 uv = vUv + vec2(cos(angle), sin(angle)) * radius * pixel * radiusPixels;
        float neighbor = circleOfConfusion(uv);
        float depthWeight = smoothstep(radius * blur - 0.31, radius * blur + 0.07, neighbor);
        float weight = mix(1.0, depthWeight, clamp((radiusPixels - overlayBlur) / radiusPixels, 0.0, 1.0));
        weight *= exp(-1.7 * radius * radius);
        sum += lensColor(uv) * weight;
        weights += weight;
      }
      center = sum / weights;
    }
    if (background && !renderBackdrop) {
      float height = smoothstep(0.0, 1.0, vUv.y);
      vec3 floorTone = vec3(0.90, 0.65, 0.44);
      vec3 topTone = vec3(0.70, 0.62, 0.89);
      center = mix(floorTone, topTone, height);
      float softCenterGlow = exp(-dot((vUv - vec2(0.5, 0.43)) * vec2(1.0, 1.45), (vUv - vec2(0.5, 0.43)) * vec2(1.0, 1.45)) * 8.0);
      center += vec3(0.028, 0.026, 0.022) * softCenterGlow;
    }
    vec3 bloom = vec3(0.0);
    vec2 bloomStep = pixel * 4.0;
    vec3 glowEast = lensColor(vUv + vec2(bloomStep.x, 0.0));
    vec3 glowWest = lensColor(vUv - vec2(bloomStep.x, 0.0));
    vec3 glowNorth = lensColor(vUv + vec2(0.0, bloomStep.y));
    vec3 glowSouth = lensColor(vUv - vec2(0.0, bloomStep.y));
    float eastPeak = max(max(glowEast.r, glowEast.g), glowEast.b);
    float westPeak = max(max(glowWest.r, glowWest.g), glowWest.b);
    float northPeak = max(max(glowNorth.r, glowNorth.g), glowNorth.b);
    float southPeak = max(max(glowSouth.r, glowSouth.g), glowSouth.b);
    bloom += max(glowEast - vec3(bloomThreshold), 0.0) * smoothstep(bloomThreshold, 1.0, eastPeak);
    bloom += max(glowWest - vec3(bloomThreshold), 0.0) * smoothstep(bloomThreshold, 1.0, westPeak);
    bloom += max(glowNorth - vec3(bloomThreshold), 0.0) * smoothstep(bloomThreshold, 1.0, northPeak);
    bloom += max(glowSouth - vec3(bloomThreshold), 0.0) * smoothstep(bloomThreshold, 1.0, southPeak);
    center += bloom * bloomStrength * 0.22;
    center += (grainNoise(gl_FragCoord.xy + grainTime * 17.0) - 0.5) * grainStrength;
    gl_FragColor = vec4(center, 1.0);
      #include <colorspace_fragment>
  }
`;

const quizBlurDuration = 320;

export function HeroLens({ softened, reduced, debug, promo, settings }) {
  const { gl, size, camera, scene, invalidate } = useThree();
  const pipeline = useRef(null);
  const targetBlur = softened ? settings.quizBlur : 0;
  const quizBlur = useRef({ value: targetBlur, from: targetBlur, to: targetBlur, start: 0 });

  useLayoutEffect(() => {
    const blur = quizBlur.current;
    if (reduced) blur.value = targetBlur;
    blur.from = blur.value;
    blur.to = targetBlur;
    blur.start = performance.now();
    invalidate();
  }, [invalidate, reduced, targetBlur]);

  useLayoutEffect(() => {
    const dpr = gl.getPixelRatio();
    const width = Math.max(1, Math.round(size.width * dpr));
    const height = Math.max(1, Math.round(size.height * dpr));
    const target = new WebGLRenderTarget(width, height, {
      type: HalfFloatType,
      depthTexture: new DepthTexture(width, height),
      samples: 4,
    });
    const material = new ShaderMaterial({
      uniforms: {
        image: { value: target.texture },
        depth: { value: target.depthTexture },
        pixel: { value: new Vector2(1 / width, 1 / height) },
        cameraNear: { value: camera.near },
        cameraFar: { value: camera.far },
        cameraDistance: { value: camera.position.z },
        maxBlur: { value: 0 },
        bloomStrength: { value: 0.34 },
        bloomThreshold: { value: 0.56 },
        overlayBlur: { value: 0 },
        showDepthBlur: { value: 1 },
        focusDepth: { value: 0 },
        focusFalloff: { value: 1 },
        grainStrength: { value: 0.025 },
        grainTime: { value: 0 },
        renderBackdrop: { value: promo },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    const geometry = new PlaneGeometry(2, 2);
    const display = new Scene();
    display.add(new Mesh(geometry, material));
    const displayCamera = new OrthographicCamera();
    const previousBackground = scene.background;
    scene.background = new Color('#dfcff4').multiplyScalar(1.8);
    pipeline.current = { target, display, displayCamera, material };
    invalidate();

    return () => {
      pipeline.current = null;
      scene.background = previousBackground;
      target.dispose();
      geometry.dispose();
      material.dispose();
    };
  }, [gl, camera, scene, invalidate, promo, size.height, size.width]);

  useLayoutEffect(() => {
    invalidate();
  }, [debug, invalidate, settings]);

  useFrame(() => {
    if (!pipeline.current) {
      gl.render(scene, camera);
      return;
    }
    const { target, display, displayCamera, material } = pipeline.current;
    material.uniforms.cameraDistance.value = camera.position.z / Math.cos(camera.rotation.x);
    material.uniforms.cameraFar.value = camera.far;
    const dpr = gl.getPixelRatio();
    material.uniforms.maxBlur.value = settings.blurSize * dpr;
    material.uniforms.bloomStrength.value = settings.bloomStrength;
    material.uniforms.bloomThreshold.value = settings.bloomThreshold;
    material.uniforms.grainTime.value += 0.016;
    material.uniforms.focusDepth.value = settings.focusDepth;
    material.uniforms.focusFalloff.value = settings.focusFalloff;
    const blur = quizBlur.current;
    if (blur.value !== blur.to) {
      const progress = Math.min(1, (performance.now() - blur.start) / quizBlurDuration);
      const eased = progress * progress * (3 - 2 * progress);
      blur.value = progress === 1 ? blur.to : blur.from + (blur.to - blur.from) * eased;
      if (progress < 1) invalidate();
    }
    material.uniforms.overlayBlur.value = blur.value * dpr;
    material.uniforms.showDepthBlur.value = debug ? 0 : 1;
    gl.setRenderTarget(target);
    gl.render(scene, camera);
    gl.setRenderTarget(null);
    gl.render(display, displayCamera);
  }, 1);
  return null;
}
