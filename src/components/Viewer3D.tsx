import React, { useEffect, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
import { Paper } from '@mui/material';
import { BoundingBox, ProfileConfig } from '../types';
import { cuttingPlane } from '../utils/cuttingPlane';

function Controls() {
  const { camera, gl } = useThree();
  const ref = useRef<OrbitControls>();

  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement);
    controls.minDistance = 0.1;
    controls.maxDistance = 100;
    controls.enableDamping = true;
    ref.current = controls;
    return () => controls.dispose();
  }, [camera, gl]);

  useFrame(() => ref.current?.update());
  return null;
}

interface Viewer3DProps {
  geometry: THREE.BufferGeometry;
  boundingBox: BoundingBox;
  cuttingPlane: ProfileConfig & { visible: boolean };
  renderMode: 'wireframe' | 'solid' | 'translucent';
}

function Plane({ config, size }: { config: ProfileConfig; size: number }) {
  // A partially edited normal/position has no plane. The same validation
  // reports the error if the user attempts to extract it.
  let frame;
  try {
    frame = cuttingPlane(config);
  } catch {
    return null;
  }
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), frame.normal);
  return (
    <mesh position={frame.point.sub(new THREE.Vector3(config.origin.x, config.origin.y, config.origin.z))} quaternion={rotation}>
      <planeGeometry args={[size, size]} />
      <meshBasicMaterial color={0xff6666} transparent opacity={0.3} side={THREE.DoubleSide} />
    </mesh>
  );
}

export default function Viewer3D({ geometry, boundingBox, cuttingPlane: config, renderMode }: Viewer3DProps) {
  const { x, y, z } = boundingBox.dimensions;
  const diagonal = Math.hypot(x, y, z);
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <Paper data-testid="3d-viewer" sx={{ width: '100%', height: 600, overflow: 'hidden' }}>
      <Canvas camera={{ position: [2, -2, 2], up: [0, 0, 1], fov: 50, near: 0.01, far: 200 }}>
        <Controls />
        <ambientLight intensity={0.6} />
        <directionalLight position={[10, -5, 10]} intensity={0.8} />
        {/* Both meshes use millimetres relative to the centre of the imported solid. */}
        <group scale={2 / diagonal}>
          <mesh geometry={geometry}>
            <meshLambertMaterial color={0x888888} side={THREE.DoubleSide}
              wireframe={renderMode === 'wireframe'} transparent={renderMode === 'translucent'} opacity={renderMode === 'translucent' ? 0.7 : 1} />
          </mesh>
          {config.visible && <Plane config={config} size={diagonal * 1.1} />}
        </group>
      </Canvas>
    </Paper>
  );
}
