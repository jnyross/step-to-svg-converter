// SVG Export functionality optimized for Shaper Origin
import { ExtractedProfile, SvgExportConfig, Curve2D } from '../types';
import { ambiguous, checkContours } from './contours';

// Generate SVG path data from 2D curves
export const generateSvgPath = (curve: Curve2D, precision: number = 3): string => {
  if (curve.points.length === 0) return '';

  const formatNumber = (num: number): string => {
    return num.toFixed(precision);
  };

  let pathData = '';

  // Move to first point
  const firstPoint = curve.points[0];
  pathData += `M ${formatNumber(firstPoint.x)} ${formatNumber(firstPoint.y)}`;

  // Add line segments
  for (let i = 1; i < curve.points.length; i++) {
    const point = curve.points[i];
    pathData += ` L ${formatNumber(point.x)} ${formatNumber(point.y)}`;
  }

  // Close path if curve is closed
  if (curve.closed) {
    pathData += ' Z';
  }

  return pathData;
};

// Generate SVG metadata
const generateMetadata = (
  profiles: ExtractedProfile[], 
  config: SvgExportConfig,
  filename?: string
): string => {
  if (!config.includeMetadata) return '';

  const escapedFilename = (filename || 'STEP file')
    // Match valid UTF-16 pairs first, then replace single code units forbidden in XML 1.0.
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD]/g,
      character => character.length === 2 ? character : '\uFFFD')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r/g, '&#13;'); // XML parsers normalize literal carriage returns to line feeds.

  return `
  <metadata>
    <title>STEP to SVG Profile Export</title>
    <description>Generated profiles from ${escapedFilename} for Shaper Origin CNC</description>
    <creator>STEP-to-SVG Converter</creator>
    <date>${new Date().toISOString()}</date>
    <profiles>${profiles.length}</profiles>
    <units>${config.units}</units>
    <scale>${config.scale}</scale>
  </metadata>`;
};

// Main SVG export function
export const exportToSvg = (
  profiles: ExtractedProfile[],
  config: SvgExportConfig,
  filename?: string
): string => {
  if (!profiles.length || profiles.some(profile => !profile.curves.length)) {
    throw new Error('No profiles to export');
  }

  const { scale, precision, units, lineWeight } = config;
  if (!(scale >= 0.1 && scale <= 10 && lineWeight >= 0.1 && lineWeight <= 2 &&
        Number.isInteger(precision) && precision >= 1 && precision <= 6 &&
        (units === 'mm' || units === 'inches'))) {
    throw new Error('Check the SVG units, scale, precision and line weight.');
  }

  // Move the drawing to the origin and flip the vertical axis for SVG.
  // Convert *before* rounding. Verify the coordinates that will actually ship.
  const { boundingBox: source, winding } = checkContours(profiles.flatMap(profile => profile.curves));
  const unit = units === 'mm' ? 'mm' : 'in';
  const mmPerUnit = unit === 'mm' ? 1 : 25.4;
  const factor = scale / mmPerUnit;
  const convert = (value: number) => Number((value * factor).toFixed(precision));
  const groups = profiles.map(profile => profile.curves.map(curve => ({
    ...curve,
    points: curve.points.map(p => ({
      x: convert(p.x - source.min.x), y: convert(source.max.y - p.y)
    }))
  })));
  // Verify on the decimal grid: binary fractions can make an exactly
  // collinear path such as (0,0), (0.1,0.3), (0.3,0.9) appear to enclose area.
  const grid = 10 ** precision;
  const ticks = (value: number) => {
    const n = Math.round(value * grid);
    if (!Number.isSafeInteger(n) || n / grid !== value) throw new Error(ambiguous);
    return n;
  };
  const drawing = checkContours(groups.flat().map(curve => ({
    ...curve, points: curve.points.map(p => ({ x: ticks(p.x), y: ticks(p.y) }))
  })));
  // The vertical flip must reverse every loop. Rounding must not flip one back.
  if (drawing.winding.some((sign, i) => sign === winding[i])) throw new Error(ambiguous);
  const { dimensions } = drawing.boundingBox;
  const width = (dimensions.x / grid).toFixed(precision);
  const height = (dimensions.y / grid).toFixed(precision);
  const zero = (0).toFixed(precision);

  // The same outline can describe a blind recess or a through-hole. A blue,
  // unfilled stroke is a Shaper guide. Never infer an operation from its size.
  let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="${width}${unit}" height="${height}${unit}"
     viewBox="${zero} ${zero} ${width} ${height}" version="1.1">`;
  svg += generateMetadata(profiles, config, filename);
  groups.forEach((curves, index) => {
    const id = `profile-${index + 1}`;
    svg += `
  <g id="${id}" class="profile">`;
    curves.forEach((curve, i) => {
      svg += `
    <path id="${id}-curve-${i + 1}" class="guideLine"
          d="${generateSvgPath(curve, precision)}"
          stroke="#0000FF" stroke-width="${lineWeight / mmPerUnit}" fill="none" />`;
    });
    svg += `
  </g>`;
  });
  return svg + '\n</svg>';
};

// Export profiles to downloadable SVG file
export const downloadSvg = (
  profiles: ExtractedProfile[],
  config: SvgExportConfig,
  filename: string = 'profile'
): void => {
  const svgContent = exportToSvg(profiles, config, filename);
  const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = `${filename.replace(/\.(step|stp)$/i, '')}_profile.svg`;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
};

// Validate SVG content for Shaper Origin compatibility
export const validateSvgForShaperOrigin = (svgContent: string): {
  valid: boolean;
  warnings: string[];
  errors: string[];
} => {
  const warnings: string[] = [];
  const errors: string[] = [];

  // Check for required elements
  if (!svgContent.includes('xmlns="http://www.w3.org/2000/svg"')) {
    errors.push('Missing SVG namespace declaration');
  }

  if (!/<path\b[^>]*\bd="\s*M\s*[-+.\d]/i.test(svgContent)) {
    errors.push('Missing SVG path data');
  }
  if (!svgContent.includes('viewBox=')) {
    warnings.push('Missing viewBox attribute - may cause scaling issues');
  } else {
    const viewBox = svgContent.match(/viewBox="([^"]*)"/)?.[1].trim().split(/[\s,]+/).map(Number);
    if (!viewBox || viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0) {
      errors.push('Invalid SVG viewBox');
    }
  }

  // Check for supported path commands
  const unsupportedCommands = /<path\b[^>]*\bd="[^"]*[QCSTAHV]/i.test(svgContent);
  if (unsupportedCommands) {
    warnings.push('Contains potentially unsupported path commands');
  }

  // Check color format
  const colorRegex = /#[0-9A-Fa-f]{6}/g;
  const colors = svgContent.match(colorRegex);
  if (!colors || colors.length === 0) {
    warnings.push('No valid hex colors found');
  }

  // Check line weights
  const mmPerUnit = /\bwidth="[\d.]+in"/.test(svgContent) ? 25.4 : 1;
  const strokeWidthRegex = /stroke-width="([^"]+)"/g;
  let match;
  while ((match = strokeWidthRegex.exec(svgContent)) !== null) {
    const width = parseFloat(match[1]) * (match[1].endsWith('mm') ? 1 : mmPerUnit);
    if (width < 0.1 || width > 2.0) {
      warnings.push(`Line weight ${width} may be outside optimal range (0.1-2.0mm)`);
    }
  }

  return {
    valid: errors.length === 0,
    warnings,
    errors
  };
};
