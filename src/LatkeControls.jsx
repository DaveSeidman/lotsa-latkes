import { button, folder, LevaPanel, useControls, useCreateStore } from 'leva';
import { defaultPhysics } from './physics';

export const defaultCamera = {
  fieldOfView: 29,
  cameraHeight: 2.08,
  downwardAngle: 15,
  focusDepth: -0.8,
  focusFalloff: 3.54,
  blurSize: 9.5,
  bloomStrength: 1.4,
  bloomThreshold: 0.32,
  quizBlur: 4.6,
};

export function useLatkeControls(onReset) {
  const store = useCreateStore();
  const camera = useControls('Camera', {
    fieldOfView: { value: defaultCamera.fieldOfView, min: 16, max: 58, step: 1, label: 'Field of view' },
    cameraHeight: { value: defaultCamera.cameraHeight, min: 0.4, max: 3.2, step: 0.02, label: 'Aim height' },
    downwardAngle: { value: defaultCamera.downwardAngle, min: 2, max: 34, step: 0.5, label: 'Downward angle' },
    bloomStrength: { value: defaultCamera.bloomStrength, min: 0, max: 1.8, step: 0.02, label: 'Bloom' },
    bloomThreshold: { value: defaultCamera.bloomThreshold, min: 0.08, max: 0.95, step: 0.01, label: 'Bloom threshold' },
    depthOfField: folder({
      focusDepth: { value: defaultCamera.focusDepth, min: -2, max: 2.2, step: 0.02, label: 'Focus depth' },
      focusFalloff: { value: defaultCamera.focusFalloff, min: 0.2, max: 5.2, step: 0.02, label: 'Focus falloff' },
      blurSize: { value: defaultCamera.blurSize, min: 0, max: 28, step: 0.5, label: 'Max blur' },
      quizBlur: { value: defaultCamera.quizBlur, min: 0, max: 24, step: 0.2, label: 'Quiz blur' },
    }),
  }, { store });

  const physics = useControls('Physics', {
    renderScale: { value: defaultPhysics.renderScale, min: 0.55, max: 1.2, step: 0.05, label: 'Render resolution' },
    solverPasses: { value: defaultPhysics.solverPasses, min: 2, max: 6, step: 1, label: 'Solver passes' },
    gravity: { value: defaultPhysics.gravity, min: 3, max: 36, step: 0.5, label: 'Gravity' },
    restitution: { value: defaultPhysics.restitution, min: 0.01, max: 0.55, step: 0.001, label: 'Restitution' },
    friction: { value: defaultPhysics.friction, min: 0.1, max: 0.95, step: 0.02, label: 'Friction' },
    airDrag: { value: defaultPhysics.airDrag, min: 0.84, max: 0.999, step: 0.001, label: 'Velocity retained in air' },
    tension: { value: defaultPhysics.tension, min: 0.4, max: 2.1, step: 0.01, label: 'Inner tension' },
    flexibility: { value: defaultPhysics.flexibility, min: 0.2, max: 1.9, step: 0.02, label: 'Flexibility' },
    stringStiffness: { value: defaultPhysics.stringStiffness, min: 18, max: 460, step: 1, label: 'String stiffness' },
    stringDamping: { value: defaultPhysics.stringDamping, min: 4, max: 60, step: 0.5, label: 'String damping' },
    spinTransfer: { value: defaultPhysics.spinTransfer, min: 0, max: 1, step: 0.01, label: 'Spin transfer' },
    spinDamping: { value: defaultPhysics.spinDamping, min: 0.74, max: 0.99, step: 0.001, label: 'Spin retained on contact' },
    crumbliness: { value: defaultPhysics.crumbliness, min: 0.3, max: 2.2, step: 0.02, label: 'Crumbliness' },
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
