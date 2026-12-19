import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  ShaderMaterial,
} from 'three';
import type {Body, Connection, World} from '../../graph/world-layout';

const palette = [
  '#38acff',
  '#ff8347',
  '#21d49d',
  '#e96eae',
  '#a485ff',
  '#f6c343',
  '#28cce6',
  '#fa536b',
  '#94d34c',
  '#6788ff',
  '#d881ff',
  '#ffb27c',
];
export const tint = (n: Body) => palette[n.group % palette.length]!;

function geometry(nodes: Body[]) {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new Float32BufferAttribute(
      nodes.flatMap((n) => [n.x, n.y, n.z]),
      3
    )
  );
  return g;
}

// Interleave long edge lists so zooming out never hides whole folders
// just because they were indexed last.
export function interleave(edges: Connection[]): Connection[] {
  if (edges.length < 5000) return edges;
  const result: Connection[] = [];
  for (let offset = 0; offset < 32; offset++) {
    for (let i = offset; i < edges.length; i += 32) result.push(edges[i]!);
  }
  return result;
}

function strands(edges: Connection[], color: string, opacity: number) {
  const g = geometry(interleave(edges).flatMap((e) => [e.source, e.target]));
  return new LineSegments(g, new LineBasicMaterial({color, transparent: true, opacity, depthWrite: false}));
}

export function nodeScale(world: World, n: Body): number {
  if (n.folder) return n.level === 1 ? 1.85 : 1.24;
  return 0.82 + Math.min(1.1, Math.log2(1 + (world.neighbors.get(n.id)?.size ?? 0)) * 0.26);
}

// Show one real citation for each of the strongest pairs, never a synthetic edge.
export function overviewLinks(edges: Connection[]): Connection[] {
  const pairs = new Map<string, {edge: Connection; count: number}>();
  for (const edge of edges) {
    const a = edge.source.group,
      b = edge.target.group;
    if (a === b) continue;
    const key = a < b ? a + ':' + b : b + ':' + a;
    const pair = pairs.get(key);
    if (pair) pair.count++;
    else pairs.set(key, {edge, count: 1});
  }
  return [...pairs.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 24)
    .map((p) => p.edge);
}

// One depth-tested draw call for all balls. Reconstruct the visible hemisphere
// per fragment so even a large vault has smooth, shaded nodes without bloom.
function balls(nodes: Body[], world: World) {
  const g = geometry(nodes);
  g.setAttribute('color', new Float32BufferAttribute(new Float32Array(nodes.length * 3), 3));
  g.setAttribute(
    'size',
    new Float32BufferAttribute(
      nodes.map((n) => nodeScale(world, n)),
      1
    )
  );
  return new Points(
    g,
    new ShaderMaterial({
      vertexColors: true,
      transparent: true,
      uniforms: {diameter: {value: 5}, referenceDepth: {value: 100}},
      vertexShader: `
      attribute float size;
      uniform float diameter, referenceDepth;
      varying vec3 tint;
      varying float depthScale;
      void main(){
        vec4 p = modelViewMatrix * vec4(position,1.);
        depthScale = clamp(referenceDepth/max(.1,-p.z),.38,2.6);
        gl_PointSize = max(2.,diameter * size * depthScale);
        gl_Position = projectionMatrix * p;
        tint = color;
      }`,
      fragmentShader: `
      varying vec3 tint;
      varying float depthScale;
      void main(){
        vec2 xy = gl_PointCoord * 2. - 1.;
        float r = length(xy);
        float aa = min(.46,fwidth(r));
        if(r>1.) discard;
        vec3 normal = vec3(xy,sqrt(max(0.,1.-r*r)));
        float light = max(0.,dot(normal,normalize(vec3(-.42,-.55,.76))));
        float specular = pow(light,14.)*.16;
        vec3 ball = tint * (.34 + .76*light) + vec3(specular);
        gl_FragColor = vec4(ball * clamp(pow(depthScale,4.),.12,1.12),1.-smoothstep(1.-aa,1.,r));
        #include <colorspace_fragment>
      }`,
    })
  );
}

export class WorldNetwork extends Group {
  private nodes: Body[];
  private dots: ReturnType<typeof balls>;
  private overview: ReturnType<typeof strands>;
  private dimmed = false;
  private inFolder = false;
  private references: ReturnType<typeof strands>;
  constructor(private world: World) {
    super();
    this.nodes = [...world.stars, ...world.folders];
    this.dots = balls(this.nodes, world);
    const featured = new Set(overviewLinks(world.edges));
    this.overview = strands([...featured], '#c3d5ff', 0.22);
    this.references = strands(
      world.edges.filter((e) => !featured.has(e)),
      '#bacbee',
      0
    );
    this.dots.renderOrder = 1;
    this.add(this.overview, this.references, this.dots);
  }
  focus(id: string) {
    const adjacent = this.world.neighbors.get(id);
    const folder = this.world.entries.get(id);
    const branch = folder?.folder && folder !== this.world.root ? folder : undefined;
    this.dimmed = !!(adjacent || branch);
    this.inFolder = !!branch;
    const attr = this.dots.geometry.getAttribute('color');
    const rgb = new Color(),
      white = new Color('#ffffff');
    this.nodes.forEach((n, i) => {
      rgb.set(tint(n));
      if (n.folder) rgb.lerp(white, n.level === 1 ? 0.38 : 0.14);
      else rgb.multiplyScalar([1, 0.74, 0.88][(n.level - 2) % 3]!);
      if (
        branch &&
        n !== branch &&
        (branch.group !== n.group || (branch.level > 1 && !n.id.startsWith(branch.id + '/')))
      )
        rgb.multiplyScalar(0.16);
      if (adjacent && id !== n.id && !adjacent.has(n.id)) rgb.multiplyScalar(0.075);
      attr.setXYZ(i, rgb.r, rgb.g, rgb.b);
    });
    attr.needsUpdate = true;
  }
  resize(distance: number, zoom: number, ratio: number): number {
    // Full adjacency is kept separately for arrows, previews and navigation.
    const budget = Math.floor(Math.max(1, zoom * zoom) * 5000);
    this.references.geometry.setDrawRange(0, 2 * budget);
    const detail = Math.min(1, Math.max(this.inFolder ? 0.65 : 0, (zoom - 1.15) / 1.6));
    const density = this.world.edges.length / Math.max(1, this.world.stars.length);
    this.overview.material.opacity = this.dimmed ? 0.05 : 0.2;
    this.references.material.opacity = ((this.dimmed ? 0.075 : 0.21) * detail) / Math.sqrt(Math.max(1, density));
    this.references.visible = detail > 0;
    const u = this.dots.material.uniforms;
    u.referenceDepth!.value = distance;
    const base = Math.min(9, Math.max(3, Math.sqrt(37000 / Math.max(1, this.nodes.length))));
    const diameter = Math.min(19, Math.max(2, base * Math.sqrt(zoom)));
    u.diameter!.value = ratio * diameter;
    return diameter;
  }
  dispose() {
    this.removeFromParent();
    for (const object of [this.overview, this.references, this.dots]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
}
