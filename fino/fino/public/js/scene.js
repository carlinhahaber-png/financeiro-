// Esfera 3D (pontos + malha) que acompanha a página inteira: muda de lado, gira e cresce conforme a rolagem.
import * as THREE from '/vendor/three/three.module.js';

export function createSphere(canvas, { reduced = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100); camera.position.z = 6;
  const group = new THREE.Group(); scene.add(group);
  group.add(new THREE.Points(new THREE.IcosahedronGeometry(1.7, 3), new THREE.PointsMaterial({ color: 0xcdaa80, size: 0.035 })));
  group.add(new THREE.Mesh(new THREE.IcosahedronGeometry(1.7, 1), new THREE.MeshBasicMaterial({ color: 0x997953, wireframe: true, transparent: true, opacity: 0.4 })));
  const N = 700, arr = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const R = 3 + Math.random() * 3, t = Math.random() * Math.PI * 2, p = Math.acos(2 * Math.random() - 1);
    arr.set([R * Math.sin(p) * Math.cos(t), R * Math.sin(p) * Math.sin(t), R * Math.cos(p)], i * 3);
  }
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(arr, 3)), new THREE.PointsMaterial({ color: 0xcdaa80, size: 0.022, transparent: true, opacity: 0.6 }));
  scene.add(stars);

  const state = { x: 2.1, s: 1.2, ry: 0, o: 1 }; let mx = 0;
  const wide = () => innerWidth > 800;
  const resize = () => { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  resize(); addEventListener('resize', resize);
  addEventListener('pointermove', (e) => { mx = e.clientX / innerWidth - 0.5; }, { passive: true });
  const draw = (time = 0) => {
    group.position.x = wide() ? state.x + mx * 0.5 : 0;
    group.scale.setScalar(wide() ? state.s : state.s * 0.8);
    group.rotation.y = state.ry; stars.rotation.y = time * 0.03 + mx * 0.4;
    canvas.style.opacity = state.o; renderer.render(scene, camera);
  };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvas.dispatchEvent(new Event('sphere-lost')); });
  if (reduced) draw();
  return { state, draw };
}
