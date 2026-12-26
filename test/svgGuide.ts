// Check the serialized drawing independently of the preview and exporter.
export function expectCircularGuide(source: string, radius: number) {
  const xml = new DOMParser().parseFromString(source, 'image/svg+xml');
  const diameter = (2 * radius).toFixed(3);
  expect(xml.documentElement.getAttribute('width')).toBe(`${diameter}mm`);
  expect(xml.documentElement.getAttribute('height')).toBe(`${diameter}mm`);
  expect(xml.documentElement.getAttribute('viewBox')).toBe(`0.000 0.000 ${diameter} ${diameter}`);
  const paths = xml.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'path');
  expect(paths).toHaveLength(1);
  expect(paths[0].getAttribute('stroke')).toBe('#0000FF');
  expect(paths[0].getAttribute('fill')).toBe('none');
  const d = paths[0].getAttribute('d')!;
  expect(d).toMatch(/^M .+ Z$/);
  const points = d.slice(2, -2).split(' L ').map(point => point.split(' ').map(Number));
  // Allow the requested 0.01 mm chord error and 0.001 mm for SVG rounding.
  let twiceArea = 0;
  points.forEach(([x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    twiceArea += x * v - y * u;
    expect(Math.abs(Math.hypot(x - radius, y - radius) - radius)).toBeLessThan(0.001);
    const midpointRadius = Math.hypot((x + u) / 2 - radius, (y + v) / 2 - radius);
    expect(midpointRadius).toBeGreaterThan(radius - 0.011);
  });
  // A retraced arc can meet both radial checks without enclosing a disk.
  expect(Math.abs(twiceArea) / 2).toBeGreaterThan(Math.PI * (radius - 0.011) ** 2);
  expect(Math.abs(twiceArea) / 2).toBeLessThan(Math.PI * (radius + 0.001) ** 2);
}
