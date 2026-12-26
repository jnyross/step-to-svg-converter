import { 
  generateDetailedGeometry,
  parseAdvancedFaces,
  validateStepFile, 
  parseStepEntities, 
  isEntitySupported, 
  validateStepEntities 
} from '../stepParser';

describe('stepParser', () => {
  describe('validateStepFile', () => {
    it('should validate a correct STEP file format', () => {
      const validStepContent = `
        ISO-10303-21;
        HEADER;
        FILE_DESCRIPTION(('STEP file'),'2;1');
        FILE_NAME('test.step','2023-01-01',('',''),('',''),'','','');
        FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
        ENDSEC;
        DATA;
        #1 = CARTESIAN_POINT('',(0.0,0.0,0.0));
        ENDSEC;
        END-ISO-10303-21;
      `;
      
      expect(validateStepFile(validStepContent)).toBe(true);
    });

    it('should reject invalid STEP file format', () => {
      const invalidStepContent = `
        This is not a STEP file
      `;
      
      expect(validateStepFile(invalidStepContent)).toBe(false);
    });

    it('should reject STEP file missing required sections', () => {
      const incompleteStepContent = `
        ISO-10303-21;
        HEADER;
        FILE_DESCRIPTION(('STEP file'),'2;1');
        ENDSEC;
      `;
      
      expect(validateStepFile(incompleteStepContent)).toBe(false);
    });
  });

  describe('parseStepEntities', () => {
    it('should parse STEP entities correctly', () => {
      const stepContent = `
        DATA;
        #1 = CARTESIAN_POINT('',(0.0,0.0,0.0));
        #2 = DIRECTION('',(1.0,0.0,0.0));
        #3 = LINE('',#1,#2);
        ENDSEC;
      `;
      
      const entities = parseStepEntities(stepContent);
      
      expect(entities).toHaveLength(3);
      expect(entities[0]).toEqual({
        id: 1,
        type: 'CARTESIAN_POINT',
        parameters: expect.any(Array),
        references: []
      });
      expect(entities[2]).toEqual({
        id: 3,
        type: 'LINE',
        parameters: expect.any(Array),
        references: [1, 2]
      });
    });

    it('should handle empty data section', () => {
      const stepContent = `
        DATA;
        ENDSEC;
      `;
      
      const entities = parseStepEntities(stepContent);
      expect(entities).toHaveLength(0);
    });
  });

  describe('parseAdvancedFaces', () => {
    it('resolves forward, shared and duplicate bounds in face order', () => {
      const content = `
        #30 = ADVANCED_FACE('top', (#05,#05), #8, .T.);
        #4 = FACE_OUTER_BOUND('',#1,.F.);
        #05 =
          FACE_BOUND ('pocket', #3 ,.F.);
        #05 = FACE_BOUND('',#2,.T.);
        #10 = ADVANCED_FACE('',(#6),#8,.T.);
        #6 = FACE_BOUND('',#3,.F.);
        #11 = ADVANCED_FACE('',(#4,
          #05),#8,.T.);
        #20 = ADVANCED_FACE('',(#4,#5,#50),#8,.T.);
      `;
      expect(parseAdvancedFaces(content)).toEqual([
        { id: 30, hasInnerBounds: true },
        { id: 10, hasInnerBounds: true },
        { id: 11, hasInnerBounds: true },
        { id: 20, hasInnerBounds: false }
      ]);
    });

    it('keeps large boundary IDs distinct and ignores files without faces', () => {
      const bound = "#9007199254740992=FACE_BOUND('',#1,.F.);";
      expect(parseAdvancedFaces(bound)).toEqual([]);
      expect(parseAdvancedFaces(bound + "#2=ADVANCED_FACE('',(#9007199254740993),#8,.T.);"))
        .toEqual([{ id: 2, hasInnerBounds: false }]);
    });

    it.each([
      "#7=FACE_BOUND('',#1,.T.);",
      "#7=FACE_BOUND('',#1, .F.);",
      "#7=FACE_BOUND('a,b',#1,.F.);",
      "#7=face_bound('',#1,.F.);",
      "#70=FACE_BOUND('',#1,.F.);",
      ''
    ])('ignores nonmatching declarations such as %s', declaration => {
      expect(parseAdvancedFaces(`#9=ADVANCED_FACE('',(#7),#8,.T.);${declaration}`))
        .toEqual([{ id: 9, hasInnerBounds: false }]);
    });

    it('keeps overlapping matches and non-numeric references compatible', () => {
      const content = `
        #1=FACE_BOUND('#205=FACE_BOUND(',#2,.F.);
        #3=ADVANCED_FACE('',(#205),#8,.T.);
        #4=ADVANCED_FACE('',(#2.5),#8,.T.);
      `;
      expect(parseAdvancedFaces(content)).toEqual([
        { id: 3, hasInnerBounds: true },
        { id: 4, hasInnerBounds: true }
      ]);
    });

    it('still rejects an invalid reference following a matched one', () => {
      const content = "#1=FACE_BOUND('',#2,.F.);#3=ADVANCED_FACE('',(#1,#(),#8,.T.);";
      expect(() => parseAdvancedFaces(content)).toThrow(SyntaxError);
    });

    it('only generates the pocket mesh when the face references an inner bound', () => {
      const points = [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }, { x: 0, y: 1, z: 1 }];
      const face = "#3=ADVANCED_FACE('',(#1),#8,.T.);";
      expect(generateDetailedGeometry(face, points).type).toBe('BoxGeometry');
      const mesh = generateDetailedGeometry(face + "#1=FACE_BOUND('',#2,.F.);", points);
      expect(Array.from(mesh.attributes.position.array)).toEqual([0, 0, 0, 1, 0, 1, 0, 1, 1]);
      expect(Array.from(mesh.index!.array)).toEqual([0, 1, 2]);
    });
  });

  describe('isEntitySupported', () => {
    it('should identify supported entities', () => {
      expect(isEntitySupported('CARTESIAN_POINT')).toBe(true);
      expect(isEntitySupported('CIRCLE')).toBe(true);
      expect(isEntitySupported('LINE')).toBe(true);
      expect(isEntitySupported('PLANE')).toBe(true);
    });

    it('should identify unsupported entities', () => {
      expect(isEntitySupported('UNSUPPORTED_ENTITY')).toBe(false);
      expect(isEntitySupported('RANDOM_TYPE')).toBe(false);
    });

    it('should be case insensitive', () => {
      expect(isEntitySupported('cartesian_point')).toBe(true);
      expect(isEntitySupported('Circle')).toBe(true);
    });
  });

  describe('validateStepEntities', () => {
    it('should validate supported entities', () => {
      const entities = [
        { id: 1, type: 'CARTESIAN_POINT', parameters: [], references: [] },
        { id: 2, type: 'CIRCLE', parameters: [], references: [] }
      ];
      
      const result = validateStepEntities(entities);
      
      expect(result.valid).toBe(true);
      expect(result.unsupportedEntities).toHaveLength(0);
    });

    it('should identify unsupported entities', () => {
      const entities = [
        { id: 1, type: 'CARTESIAN_POINT', parameters: [], references: [] },
        { id: 2, type: 'UNSUPPORTED_TYPE', parameters: [], references: [] }
      ];
      
      const result = validateStepEntities(entities);
      
      expect(result.valid).toBe(false);
      expect(result.unsupportedEntities).toContain('UNSUPPORTED_TYPE');
    });

    it('should handle duplicate unsupported entity types', () => {
      const entities = [
        { id: 1, type: 'UNSUPPORTED_TYPE', parameters: [], references: [] },
        { id: 2, type: 'UNSUPPORTED_TYPE', parameters: [], references: [] },
        { id: 3, type: 'ANOTHER_UNSUPPORTED', parameters: [], references: [] }
      ];
      
      const result = validateStepEntities(entities);
      
      expect(result.valid).toBe(false);
      expect(result.unsupportedEntities).toHaveLength(2);
      expect(result.unsupportedEntities).toContain('UNSUPPORTED_TYPE');
      expect(result.unsupportedEntities).toContain('ANOTHER_UNSUPPORTED');
    });
  });
});