import { MAX_POINTS } from '../contours';
import { downloadSvg, generateSvgPath, exportToSvg, validateSvgForShaperOrigin } from '../svgExporter';
import { ExtractedProfile, DEFAULT_SVG_CONFIG } from '../../types';

describe('svgExporter', () => {
  const mockProfile: ExtractedProfile = {
    id: 'test-profile',
    curves: [
      {
        type: 'line',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 }
        ],
        closed: true
      }
    ],
    boundingBox: {
      min: { x: 0, y: 0 },
      max: { x: 10, y: 10 },
      center: { x: 5, y: 5 },
      dimensions: { x: 10, y: 10 }
    },
    area: 100,
    length: 40
  };

  it('an empty export fails before creating a download', () => {
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click');
    try {
      expect(() => downloadSvg([], DEFAULT_SVG_CONFIG)).toThrow(/export/i);
      expect(click).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
    }
  });

  describe('generateSvgPath', () => {
    it('should generate correct SVG path for open curve', () => {
      const openCurve = {
        type: 'line' as const,
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 5 },
          { x: 20, y: 0 }
        ],
        closed: false
      };

      const path = generateSvgPath(openCurve, 2);
      expect(path).toBe('M 0.00 0.00 L 10.00 5.00 L 20.00 0.00');
    });

    it('should generate correct SVG path for closed curve', () => {
      const closedCurve = {
        type: 'line' as const,
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 }
        ],
        closed: true
      };

      const path = generateSvgPath(closedCurve, 1);
      expect(path).toBe('M 0.0 0.0 L 10.0 0.0 L 10.0 10.0 Z');
    });

    it('should handle empty curve', () => {
      const emptyCurve = {
        type: 'line' as const,
        points: [],
        closed: false
      };

      const path = generateSvgPath(emptyCurve, 2);
      expect(path).toBe('');
    });

    it('should respect precision parameter', () => {
      const curve = {
        type: 'line' as const,
        points: [
          { x: 1.23456, y: 2.34567 },
          { x: 3.45678, y: 4.56789 }
        ],
        closed: false
      };

      const path3 = generateSvgPath(curve, 3);
      expect(path3).toBe('M 1.235 2.346 L 3.457 4.568');

      const path1 = generateSvgPath(curve, 1);
      expect(path1).toBe('M 1.2 2.3 L 3.5 4.6');
    });
  });

  describe('exportToSvg', () => {
    it('should generate valid SVG content', () => {
      const svg = exportToSvg([mockProfile], DEFAULT_SVG_CONFIG, 'test.step');
      
      expect(svg).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
      expect(svg).toContain('</svg>');
      expect(svg).toContain('viewBox=');
      expect(svg).toContain('profile-1');
    });

    it('should include metadata when enabled', () => {
      const configWithMetadata = { ...DEFAULT_SVG_CONFIG, includeMetadata: true };
      const svg = exportToSvg([mockProfile], configWithMetadata, 'test.step');
      
      expect(svg).toContain('<metadata>');
      expect(svg).toContain('test.step');
      expect(svg).toContain('STEP to SVG Profile Export');
    });

    const readDescription = (filename: string) => {
      const svg = exportToSvg([mockProfile], DEFAULT_SVG_CONFIG, filename);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      expect(doc.querySelector('parsererror')).toBeNull();
      const description = doc.querySelector('metadata > description');
      expect(description?.childElementCount).toBe(0);
      return description?.textContent;
    };

    it.each([
      ['an ampersand', 'A&B.step'],
      ['Unicode and apostrophes', "O'Brien – 部品 🛠.stp"],
      ['literal entity references', 'A&amp;B &#65;.step'],
      ['XML delimiters', '"<part>" ]]>.step'],
      ['element-like text', 'part<extra/>.step'],
      ['whitespace', 'tab\tline\nreturn\r\n.step']
    ])('round-trips %s as plain text in SVG metadata', (_, filename) => {
      expect(readDescription(filename)).toBe(
        `Generated profiles from ${filename} for Shaper Origin CNC`
      );
    });

    it('replaces only characters forbidden in XML 1.0', () => {
      const filename = 'a\u0000\u000B\u001Fb\uD800c\uDC00d\uFFFE\uFFFF.step';
      expect(readDescription(filename)).toBe(
        'Generated profiles from a\uFFFD\uFFFD\uFFFDb\uFFFDc\uFFFDd\uFFFD\uFFFD.step for Shaper Origin CNC'
      );
    });

    it('should exclude metadata when disabled', () => {
      const configWithoutMetadata = { ...DEFAULT_SVG_CONFIG, includeMetadata: false };
      const svg = exportToSvg([mockProfile], configWithoutMetadata, 'A&B.step');
      
      expect(svg).not.toContain('<metadata>');
      expect(svg).toBe(exportToSvg([mockProfile], configWithoutMetadata));
    });

    it('uses only blue guide strokes, independent of area', () => {
      const svg = exportToSvg([mockProfile], DEFAULT_SVG_CONFIG);
      
      expect(svg).toContain('class="guideLine"');
      expect(svg).toContain('stroke="#0000FF"');
      expect(svg).not.toMatch(/throughCut|engraving|pocket|#FF0000/i);
    });

    it('should apply scaling', () => {
      const scaledConfig = { ...DEFAULT_SVG_CONFIG, scale: 2.0 };
      const svg = exportToSvg([mockProfile], scaledConfig);
      
      // The viewBox should reflect the scaled dimensions
      expect(svg).toContain('viewBox="0.000 0.000 20.000 20.000"');
    });

    it('should handle unit conversion', () => {
      const inchConfig = { ...DEFAULT_SVG_CONFIG, units: 'inches' as const };
      const svg = exportToSvg([mockProfile], inchConfig);
      
      expect(svg).toContain('width="0.394in" height="0.394in"');
      expect(svg).toContain('viewBox="0.000 0.000 0.394 0.394"');
      expect(svg).not.toMatch(/(?:width|height)="[^"]*inches"/);
      expect(Number(svg.match(/stroke-width="([^"]+)"/)?.[1]) * 25.4).toBeCloseTo(inchConfig.lineWeight);
      expect(validateSvgForShaperOrigin(svg)).toEqual({ valid: true, errors: [], warnings: [] });
    });

    it('should throw error for empty profiles array', () => {
      expect(() => {
        exportToSvg([], DEFAULT_SVG_CONFIG);
      }).toThrow('No profiles to export');
    });

    it('should handle multiple profiles', () => {
      const moved = mockProfile.curves.map(c => ({ ...c, points: c.points.map(p => ({ ...p, x: p.x + 12 })) }));
      const svg = exportToSvg([mockProfile, { ...mockProfile, curves: moved }], DEFAULT_SVG_CONFIG);
      expect(svg).toContain('profile-1');
      expect(svg).toContain('profile-2');
      expect(svg).toContain('width="22.000mm"');
    });

    it('converts only once and refuses a precision that closes the gap', () => {
      const curve = mockProfile.curves[0];
      const shifted = { ...curve, points: curve.points.map(p => ({ ...p, x: p.x + 10.0004 })) };
      const part = { ...mockProfile, curves: [curve, shifted] };
      expect(() => exportToSvg([part], DEFAULT_SVG_CONFIG)).toThrow(/precision/);
      const svg = exportToSvg([part], { ...DEFAULT_SVG_CONFIG, scale: 10 });
      expect(svg).toContain('width="200.004mm"');
      expect(svg).toContain('M 100.004 100.000');
      const narrow = { ...curve, points: curve.points.map(p => ({ ...p, x: p.x && 1.23456 })) };
      const scaled = exportToSvg([{ ...part, curves: [narrow] }], { ...DEFAULT_SVG_CONFIG, scale: 10 });
      expect(scaled).toContain('width="12.346mm"');
      expect(scaled).toContain('L 12.346 100.000');
    });

    it.each([
      [], [{ ...mockProfile.curves[0], closed: false }],
      [mockProfile.curves[0], mockProfile.curves[0]],
      [{ ...mockProfile.curves[0], points: [{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 }] }],
      [{ ...mockProfile.curves[0], points: [{ x: NaN, y: 1 }, { x: 2, y: 3 }, { x: 1, y: 2 }] }],
      [{ ...mockProfile.curves[0], points: [{ x: 0, y: 0 }, { x: 3, y: 3 }, { x: 0, y: 3 }, { x: 4, y: 0 }] }]
    ].map(curves => ({ curves })))('rejects invalid or ambiguous contours %#', ({ curves }) => {
      expect(() => exportToSvg([{ ...mockProfile, curves }], DEFAULT_SVG_CONFIG)).toThrow();
    });

    it.each([{ scale: 0 }, { scale: Infinity }, { precision: 2.5 }, { lineWeight: -1 }])(
      'rejects invalid export settings %j', settings => {
        expect(() => exportToSvg([mockProfile], { ...DEFAULT_SVG_CONFIG, ...settings })).toThrow(/scale/);
      }
    );

    it('preserves handedness when converting upward model Y to downward SVG Y', () => {
      const triangle = { ...mockProfile.curves[0], points: mockProfile.curves[0].points.slice(0, 3) };
      const svg = exportToSvg([{ ...mockProfile, curves: [triangle] }], DEFAULT_SVG_CONFIG);
      expect(svg).toContain('M 0.000 10.000 L 10.000 10.000 L 10.000 0.000 Z');
    });

    it.each([
      { issue: 'collapses', paths: [[[0, 0.9], [0.1, 0.601], [0.3, 0]]] },
      { issue: 'changes winding', paths: [[[0, 0.3], [0.142, 0.142], [0.2, 0]]] },
      { issue: 'touches another path', paths: [
        [[0, 0.9], [0.3, 0], [0, 0]], [[0.1, 0.601], [0.3, 0.9], [0.3, 0.6]]
      ] }
    ])('refuses a sloped path that $issue on the final decimal grid', ({ paths }) => {
      const curves = paths.map(path => ({ ...mockProfile.curves[0], points: path.map(([x, y]) => ({ x, y })) }));
      const part = { ...mockProfile, curves };
      expect(() => exportToSvg([part], { ...DEFAULT_SVG_CONFIG, precision: 1 })).toThrow(/precision/);
      expect(exportToSvg([part], DEFAULT_SVG_CONFIG).match(/<path /g)).toHaveLength(paths.length);
    });

    it('rejects adjacent segments that backtrack after rounding', () => {
      const points = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 2, y: 0.0004 }, { x: 0, y: 2 }];
      const profile = { ...mockProfile, curves: [{ ...mockProfile.curves[0], points }] };
      expect(() => exportToSvg([profile], DEFAULT_SVG_CONFIG)).toThrow(/precision/);
      expect(exportToSvg([profile], { ...DEFAULT_SVG_CONFIG, precision: 4 })).toContain('guideLine');
    });

    it('keeps disjoint triangles even when their extents overlap', () => {
      const curve = mockProfile.curves[0];
      const a = { ...curve, points: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 3 }] };
      const b = { ...curve, points: [{ x: 4, y: 4 }, { x: 4, y: 2 }, { x: 2, y: 4 }] };
      const svg = exportToSvg([{ ...mockProfile, curves: [a, b] }], DEFAULT_SVG_CONFIG);
      expect(svg.match(/<path /g)).toHaveLength(2);
    });

    it('rejects oversized outlines before converting them', () => {
      const points = Array.from({ length: MAX_POINTS + 1 }, (_, x) => ({ x, y: x % 2 }));
      const curve = { ...mockProfile.curves[0], points };
      expect(() => exportToSvg([{ ...mockProfile, curves: [curve] }], DEFAULT_SVG_CONFIG)).toThrow(/too complex/);
    });

    it('bounds validation work even on nearly parallel runs of segments', () => {
      const points = Array.from({ length: 2101 }, (_, y) => ({ x: y % 2, y }));
      points.push({ x: -1, y: 2100 }, { x: -1, y: 0 });
      const profile = { ...mockProfile, curves: [{ ...mockProfile.curves[0], points }] };
      expect(() => exportToSvg([profile], DEFAULT_SVG_CONFIG)).toThrow(/too complex/);
    });
  });

  describe('validateSvgForShaperOrigin', () => {
    it('a millimetre stroke in an inch document is already a physical width', () => {
      const guide = generateSvgPath({ type: 'line', closed: false, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] });
      expect(guide).toBe('M 0.000 0.000 L 1.000 1.000');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1in" viewBox="0 0 1 1">
        <path d="${guide}" stroke="#0000ff" stroke-width="0.25mm"/></svg>`;
      expect(validateSvgForShaperOrigin(svg).warnings).toEqual([]);
      expect(validateSvgForShaperOrigin(svg.replace('0.25mm', '0.25')).warnings).toEqual([
        expect.stringMatching(/Line weight/),
      ]);
    });

    it('rejects an empty drawing or zero-sized viewport', () => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 0"></svg>';
      expect(validateSvgForShaperOrigin(svg).errors).toEqual(['Missing SVG path data', 'Invalid SVG viewBox']);
    });
    it('should validate correct SVG content', () => {
      const validSvg = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
          <path d="M 0 0 L 100 0" stroke="#FF0000" stroke-width="0.25" fill="none"/>
        </svg>
      `;
      
      const result = validateSvgForShaperOrigin(validSvg);
      
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should detect missing namespace', () => {
      const invalidSvg = `
        <svg viewBox="0 0 100 100">
          <path d="M 0 0 L 100 0" stroke="#FF0000" stroke-width="0.25"/>
        </svg>
      `;
      
      const result = validateSvgForShaperOrigin(invalidSvg);
      
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Missing SVG namespace declaration');
    });

    it('should warn about missing viewBox', () => {
      const svgWithoutViewBox = `
        <svg xmlns="http://www.w3.org/2000/svg">
          <path d="M 0 0 L 100 0" stroke="#FF0000" stroke-width="0.25"/>
        </svg>
      `;
      
      const result = validateSvgForShaperOrigin(svgWithoutViewBox);
      
      expect(result.warnings).toContain('Missing viewBox attribute - may cause scaling issues');
    });

    it('should warn about extreme line weights', () => {
      const svgWithExtremeLineWeight = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
          <path d="M 0 0 L 100 0" stroke="#FF0000" stroke-width="5.0"/>
        </svg>
      `;
      
      const result = validateSvgForShaperOrigin(svgWithExtremeLineWeight);
      
      expect(result.warnings.some(w => w.includes('Line weight 5 may be outside optimal range'))).toBe(true);
    });

    it('should warn about unsupported path commands', () => {
      const svgWithUnsupportedCommands = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
          <path d="M 0 0 Q 50 50 100 0" stroke="#FF0000" stroke-width="0.25"/>
        </svg>
      `;
      
      const result = validateSvgForShaperOrigin(svgWithUnsupportedCommands);
      
      expect(result.warnings).toContain('Contains potentially unsupported path commands');
    });

    it('should warn about missing colors', () => {
      const svgWithoutColors = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
          <path d="M 0 0 L 100 0"/>
        </svg>
      `;
      
      const result = validateSvgForShaperOrigin(svgWithoutColors);
      
      expect(result.warnings).toContain('No valid hex colors found');
    });
  });
});
