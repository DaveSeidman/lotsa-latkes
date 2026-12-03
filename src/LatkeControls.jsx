import { button, folder, LevaPanel, useControls, useCreateStore } from 'leva';
import { defaultPhysics } from './physics';

export const defaultCamera = {
  fieldOfView: 29,
  cameraHeight: 2.08,
  downwardAngle: 15,
  focusDepth: -1.3,
  focusFalloff: 2.1,
  blurSize: 9.5,
  bloomStrength: 0.98,
  bloomThreshold: 0.56,
  quizBlur: 4.6,
};

export function useLatkeControls(onReset) {
  const store = useCreateStore();
  const camera = useControls('Camera', {
    fieldOfView: { value: defaultCamera.fieldOfView, min: 16, max: 58, step: 1, label: 'Field of view' },
    cameraHeight: { value: defaultCamera.cameraHeight, min: 0.4, max: 3.2, step: 0.02, label: 'Aim height' },
    downwardAngle: { value: defaultCamera.downwardAngle, min: 2, max: 34, step: 0.5, label: 'Downward angle' },
    bloomStrength: { value: defaultCamera.bloomStrength, min: 0, max: 1.5, step: 0.02, label: 'Bloom' },
    bloomThreshold: { value: defaultCamera.bloomThreshold, min: 0.25, max: 0.95, step: 0.01, label: 'Bloom threshold' },
    depthOfField: folder({
      focusDepth: { value: defaultCamera.focusDepth, min: -2.1, max: 2, step: 0.02, label: 'Focus depth' },
      focusFalloff: { value: defaultCamera.focusFalloff, min: 0.2, max: 4.8, step: 0.02, label: 'Focus falloff' },
      blurSize: { value: defaultCamera.blurSize, min: 0, max: 28, step: 0.5, label: 'Max blur' },
      quizBlur: { value: defaultCamera.quizBlur, min: 0, max: 24, step: 0.2, label: 'Quiz blur' },
    }),
  }, { store });

  const physics = useControls('Physics', {
    gravity: { value: defaultPhysics.gravity, min: 3, max: 36, step: 0.5, label: 'Gravity' },
    restitution: { value: defaultPhysics.restitution, min: 0, max: 0.35, step: 0.001, label: 'Restitution' },
    friction: { value: defaultPhysics.friction, min: 0.1, max: 1, step: 0.02, label: 'Friction' },
    airDrag: { value: defaultPhysics.airDrag, min: 0.84, max: 0.995, step: 0.001, label: 'Velocity retained in air' },
    tension: { value: defaultPhysics.tension, min: 0.55, max: 2.1, step: 0.01, label: 'Inner tension' },
    flexibility: { value: defaultPhysics.flexibility, min: 0.22, max: 1.6, step: 0.02, label: 'Flexibility' },
    stringStiffness: { value: defaultPhysics.stringStiffness, min: 18, max: 420, step: 1, label: 'String stiffness' },
    stringDamping: { value: defaultPhysics.stringDamping, min: 4, max: 26, step: 0.5, label: 'String damping' },
    spinTransfer: { value: defaultPhysics.spinTransfer, min: 0, max: 0.9, step: 0.01, label: 'Spin transfer' },
    spinDamping: { value: defaultPhysics.spinDamping, min: 0.81, max: 0.98, step: 0.001, label: 'Spin retained on contact' },
    crumbliness: { value: defaultPhysics.crumbliness, min: 0.3, max: 1.9, step: 0.02, label: 'Crumbliness' },
    'Drop a fresh batch': button(onReset),
  }, { store }, [onReset]);

  return { store, camera, physics };
}

export function LatkeControls({ store, visible, inQuiz = false }) {
  if (!visible) return null;
  return <aside className={`latke-controls${inQuiz ? ' in-quiz' : ''}`} aria-label="Live latke controls">
    <LevaPanel store={store} fill titleBar={{ title: 'Latke controls', drag: false, filter: false }} />
  </aside>;
}
