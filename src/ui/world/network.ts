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

export function nodeScale(world: World, n: Body): number {
  if (n.folder) return 1.3;
  return 0.82 + Math.min(1.1, Math.log2(1 + (world.neighbors.get(n.id)?.size ?? 0)) * 0.17);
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
        gl_FragColor = vec4(ball * clamp(pow(depthScale,1.7),.34,1.14),1.-smoothstep(1.-aa,1.,r));
        #include <colorspace_fragment>
      }`,
    })
  );
}

export class WorldNetwork extends Group {
  private nodes: Body[];
  private dots: ReturnType<typeof balls>;
  private lines: LineSegments<BufferGeometry, LineBasicMaterial>;
  private dimmed = false;
  constructor(private world: World) {
    super();
    this.nodes = world.stars;
    this.dots = balls(this.nodes, world);
    // Share the position buffer so moving a hub only writes one point, even
    // when hundreds of references lead to it. Draw reciprocal pairs once.
    const indices = new Map(this.nodes.map((n, i) => [n, i]));
    const seen = new Set<string>();
    const pairs = world.edges.filter(({source, target}) => {
      const a = indices.get(source)!, b = indices.get(target)!;
      const key = Math.min(a, b) + ':' + Math.max(a, b);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', this.dots.geometry.getAttribute('position'));
    geometry.setIndex(interleave(pairs).flatMap(e => [indices.get(e.source)!, indices.get(e.target)!]));
    this.lines = new LineSegments(geometry, new LineBasicMaterial({
      color: '#d6e3ff', transparent: true, opacity: 0.28, depthWrite: false
    }));
    this.lines.frustumCulled = this.dots.frustumCulled = false;
    this.dots.renderOrder = 1;
    this.add(this.lines, this.dots);
  }
  updatePositions() {
    const attr = this.dots.geometry.getAttribute('position');
    this.nodes.forEach(({x, y, z}, i) => attr.setXYZ(i, x, y, z));
    attr.needsUpdate = true;
  }
  focus(id: string) {
    const adjacent = this.world.neighbors.get(id);
    const folder = this.world.entries.get(id);
    const branch = folder?.folder && folder !== this.world.root ? folder : undefined;
    this.dimmed = !!(adjacent || branch);
    const attr = this.dots.geometry.getAttribute('color');
    const rgb = new Color();
    this.nodes.forEach((n, i) => {
      rgb.set(tint(n));
      if (
        branch &&
        n !== branch &&
        (branch.group !== n.group || (branch.level > 1 && !n.id.startsWith(branch.id + '/')))
      )
        rgb.multiplyScalar(0.16);
      if (adjacent && id !== n.id && !adjacent.has(n.id)) rgb.multiplyScalar(0.035);
      attr.setXYZ(i, rgb.r, rgb.g, rgb.b);
    });
    attr.needsUpdate = true;
  }
  resize(distance: number, zoom: number, ratio: number): number {
    // Full adjacency is kept separately for arrows, previews and navigation.
    const budget = Math.floor(Math.max(1, zoom * zoom) * 12000);
    this.lines.geometry.setDrawRange(0, 2 * budget);
    const density = (this.lines.geometry.index?.count ?? 0) / Math.max(1, this.nodes.length * 2);
    this.lines.material.opacity = this.dimmed ? 0.055 : 0.32 / Math.sqrt(Math.max(1, density / 2));
    const u = this.dots.material.uniforms;
    u.referenceDepth!.value = distance;
    const base = Math.min(6, Math.max(2.2, 18 / Math.pow(Math.max(1, this.nodes.length), 0.22)));
    const diameter = Math.min(19, Math.max(2, base * Math.sqrt(zoom)));
    u.diameter!.value = ratio * diameter;
    return diameter;
  }
  dispose() {
    this.removeFromParent();
    for (const object of [this.lines, this.dots]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
}
