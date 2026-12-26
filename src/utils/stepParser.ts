import { StepEntity, BoundingBox } from '../types';

// Long comment tokens can abort the bundled STEP reader. Replace comments
// with a single space, preserving quoted strings (including doubled quotes)
// and all original bytes. Never compile an entity reference as a regex.
export function stepBytes(source: Uint8Array) {
  // TextDecoder accepts a UTF-8 BOM, but the native reader expects ISO- first.
  if (source[0] === 0xef && source[1] === 0xbb && source[2] === 0xbf) source = source.subarray(3);
  let bytes = source, quoted = false, write = 0;
  let inData = false, start = true;
  for (let i = 0; i < source.length; i++) {
    const byte = source[i];
    if (byte === 39) quoted = !quoted;
    if (!quoted && byte === 47 && source[i + 1] === 42) { // /*
      if (bytes === source) bytes = new Uint8Array(source);
      i += 2;
      while (i < source.length && !(source[i] === 42 && source[i + 1] === 47)) i++;
      if (i === source.length) throw new Error('Unterminated STEP comment.');
      i++;
      bytes[write++] = 32;
      continue;
    }
    // The native reader can silently skip a damaged record between two
    // solids. Each DATA statement must start with an entity number.
    if (start && byte > 32) {
      start = false;
      if (byte !== 35) {
        const tag = String.fromCharCode(...Array.from(source.subarray(i, i + 6))).toUpperCase();
        if (inData && tag !== 'ENDSEC') throw new Error('Invalid STEP data record.');
        inData = tag.startsWith('DATA');
      }
    }
    if (!quoted && byte === 59) start = true;
    if (!quoted && byte === 35) { // # followed by a Standard_Integer
      let id = 0;
      for (let j = i + 1; source[j] >= 48 && source[j] <= 57; j++) {
        id = id * 10 + source[j] - 48;
        if (j - i > 10 || id > 2147483647) throw new Error('STEP entity ID exceeds the supported 32-bit range.');
      }
    }
    if (bytes !== source) bytes[write] = byte;
    write++;
  }
  if (quoted) throw new Error('Unterminated STEP string.');
  return bytes.subarray(0, write);
}

// These text helpers inspect STEP records. Geometry comes from the transferred
// solids in stepSolid, never from unplaced construction points or face flags.
export const validateStepFile = (content: string): boolean => {
  // A delimiter in a product name does not complete a truncated file.
  return /^\s*ISO-10303-21\s*;\s*HEADER\s*;/i.test(content) &&
    /\bENDSEC\s*;\s*END-ISO-10303-21\s*;\s*$/i.test(content) &&
    /FILE_DESCRIPTION/i.test(content) && /FILE_NAME/i.test(content) &&
    /FILE_SCHEMA/i.test(content) && /\bDATA\b/i.test(content) && !content.includes('\0');
};

// Parse STEP entities from file content
export const parseStepEntities = (content: string): StepEntity[] => {
  const entities: StepEntity[] = [];
  
  // Extract DATA section
  const dataSection = content.substring(
    content.indexOf('DATA;') + 5,
    content.indexOf('ENDSEC;', content.indexOf('DATA;'))
  );

  // Parse individual entities (simplified parser)
  const entityRegex = /#(\d+)\s*=\s*([A-Z_]+)\s*\((.*?)\)\s*;/g;
  let match;

  while ((match = entityRegex.exec(dataSection)) !== null) {
    const [, id, type, params] = match;
    
    // Parse parameters (simplified)
    const parameters = params.split(',').map(param => param.trim());
    
    // Extract references to other entities
    const references: number[] = [];
    parameters.forEach(param => {
      const refMatch = param.match(/#(\d+)/g);
      if (refMatch) {
        refMatch.forEach(ref => {
          references.push(parseInt(ref.substring(1)));
        });
      }
    });

    entities.push({
      id: parseInt(id),
      type,
      parameters,
      references
    });
  }

  return entities;
};

// Calculate bounding box from CARTESIAN_POINT entities
export const calculateBoundingBox = (points: Array<{ x: number; y: number; z: number }>): BoundingBox => {
  if (points.length === 0) {
    return {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 0, y: 0, z: 0 },
      center: { x: 0, y: 0, z: 0 },
      dimensions: { x: 0, y: 0, z: 0 }
    };
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  points.forEach(point => {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  });

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const centerZ = (minZ + maxZ) / 2;

  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    center: { x: centerX, y: centerY, z: centerZ },
    dimensions: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ }
  };
};

// Supported STEP entities as per PRD
export const SUPPORTED_ENTITIES = [
  'CARTESIAN_POINT',
  'CIRCLE',
  'LINE',
  'CYLINDRICAL_SURFACE',
  'PLANE',
  'CONICAL_SURFACE',
  'SPHERICAL_SURFACE',
  'B_SPLINE_SURFACE',
  'B_SPLINE_CURVE',
  'COMPOSITE_CURVE',
  'ADVANCED_BREP_SHAPE_REPRESENTATION',
  'MANIFOLD_SOLID_BREP'
];

// Check if entity is supported
export const isEntitySupported = (entityType: string): boolean => {
  return SUPPORTED_ENTITIES.includes(entityType.toUpperCase());
};

// Validate STEP file entities
export const validateStepEntities = (entities: StepEntity[]): { 
  valid: boolean; 
  unsupportedEntities: string[] 
} => {
  const unsupportedEntities: string[] = [];
  
  entities.forEach(entity => {
    if (!isEntitySupported(entity.type)) {
      if (!unsupportedEntities.includes(entity.type)) {
        unsupportedEntities.push(entity.type);
      }
    }
  });

  return {
    valid: unsupportedEntities.length === 0,
    unsupportedEntities
  };
};
