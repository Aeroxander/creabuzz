import type { Predict } from "@colyseus/sdk";
import * as THREE from "three";
import {
  EYE_HEIGHT,
  OBSTACLES,
  TEAM_COLORS,
  WORLD_HALF,
} from "../shared/constants.js";
import type { ArenaPlayer, ArenaState } from "../shared/schema.js";

interface RemoteVisual {
  group: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
  team: number;
  name: string;
  label: THREE.Sprite;
  labelTexture: THREE.CanvasTexture;
}

interface Tracer {
  line: THREE.Line;
  expires: number;
}

interface ShotPayload {
  from: string;
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function teamColor(team: number): THREE.Color {
  return new THREE.Color(TEAM_COLORS[team] ?? TEAM_COLORS[0]);
}

/** The first-person arena renderer: geometry, remote bodies, tracers and the view-model. */
export class ArenaScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly remotes = new Map<string, RemoteVisual>();
  private readonly tracers: Tracer[] = [];
  private readonly teamMaterials: THREE.MeshStandardMaterial[];
  private readonly gunMaterial: THREE.MeshStandardMaterial;
  private readonly labelColors: string[];
  private muzzle!: THREE.Mesh;
  private muzzleUntil = 0;

  constructor(stage: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(
      stage.clientWidth || window.innerWidth,
      stage.clientHeight || window.innerHeight,
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    stage.appendChild(this.renderer.domElement);
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute("aria-label", "Arena first-person viewport");
    this.canvas.tabIndex = 0;

    this.camera = new THREE.PerspectiveCamera(
      78,
      (stage.clientWidth || window.innerWidth) /
        (stage.clientHeight || window.innerHeight),
      0.05,
      120,
    );
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera);

    this.scene.background = new THREE.Color(0x080e1b);
    this.scene.fog = new THREE.Fog(0x080e1b, 26, 56);
    this.scene.add(new THREE.HemisphereLight(0xb8d6ff, 0x241b34, 1.25));
    const sun = new THREE.DirectionalLight(0xfff1dd, 2.4);
    sun.position.set(12, 24, 8);
    this.scene.add(sun);
    this.labelColors = TEAM_COLORS.map((color) => color);

    this.teamMaterials = TEAM_COLORS.map(
      (color) =>
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.45,
          metalness: 0.25,
          emissive: new THREE.Color(color).multiplyScalar(0.16),
        }),
    );
    this.gunMaterial = new THREE.MeshStandardMaterial({
      color: 0x101722,
      roughness: 0.32,
      metalness: 0.72,
    });

    this.buildWorld();
    this.buildViewModel();
    window.addEventListener("resize", this.onResize);
  }

  private buildWorld(): void {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2),
      new THREE.MeshStandardMaterial({
        color: 0x182233,
        roughness: 0.92,
        metalness: 0.08,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(WORLD_HALF * 2, 18, 0x36516f, 0x1d2c40);
    grid.position.y = 0.012;
    this.scene.add(grid);

    for (const team of [0, 1]) {
      const pad = new THREE.Mesh(
        new THREE.PlaneGeometry(WORLD_HALF * 1.15, 3.2),
        new THREE.MeshBasicMaterial({
          color: teamColor(team),
          transparent: true,
          opacity: 0.11,
          depthWrite: false,
        }),
      );
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(0, 0.02, (team === 0 ? 1 : -1) * 15);
      this.scene.add(pad);
    }

    const edgeMaterial = new THREE.LineBasicMaterial({
      color: 0x5a769c,
      transparent: true,
      opacity: 0.55,
    });
    for (const box of OBSTACLES) {
      const isWall = box.height >= 4;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(box.hx * 2, box.height, box.hz * 2),
        new THREE.MeshStandardMaterial({
          color: isWall ? 0x111b2c : 0x2a3852,
          roughness: 0.7,
          metalness: 0.25,
        }),
      );
      mesh.position.set(box.x, box.height / 2, box.z);
      this.scene.add(mesh);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry),
        edgeMaterial,
      );
      edges.position.copy(mesh.position);
      this.scene.add(edges);
    }
  }

  private buildViewModel(): void {
    const gun = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.14, 0.46),
      this.gunMaterial,
    );
    body.position.set(0.29, -0.25, -0.52);
    body.rotation.x = -0.06;
    const barrel = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.055, 0.32),
      this.gunMaterial,
    );
    barrel.position.set(0.29, -0.22, -0.82);
    const sight = new THREE.Mesh(
      new THREE.BoxGeometry(0.035, 0.05, 0.07),
      this.gunMaterial,
    );
    sight.position.set(0.29, -0.16, -0.5);
    this.muzzle = new THREE.Mesh(
      new THREE.SphereGeometry(0.052, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffe3a0 }),
    );
    this.muzzle.position.set(0.29, -0.22, -0.99);
    this.muzzle.visible = false;
    gun.add(body, barrel, sight, this.muzzle);
    this.camera.add(gun);
  }

  private makeLabel(
    name: string,
    team: number,
  ): { sprite: THREE.Sprite; texture: THREE.CanvasTexture } {
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 80;
    const context = canvas.getContext("2d");
    if (context) {
      context.font = "700 32px Inter, system-ui, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillStyle = "rgba(5, 10, 19, 0.66)";
      context.fillRect(20, 12, 344, 56);
      context.fillStyle = this.labelColors[team] ?? "#ffffff";
      context.fillText(name.slice(0, 20) || "Player", 192, 42);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(2.3, 0.48, 1);
    sprite.position.y = 2.16;
    return { sprite, texture };
  }

  private remoteFor(sessionId: string, player: ArenaPlayer): RemoteVisual {
    const team = player.team === 1 ? 1 : 0;
    const group = new THREE.Group();
    const material = this.teamMaterials[team];
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.32, 0.86, 4, 8),
      material,
    );
    body.position.y = 0.78;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 12, 8),
      material,
    );
    head.position.y = 1.66;
    const gun = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.11, 0.46),
      this.gunMaterial,
    );
    gun.position.set(0.26, 1.12, -0.3);
    group.add(body, head, gun);

    const name = player.name || "Player";
    const { sprite, texture } = this.makeLabel(name, team);
    group.add(sprite);
    this.scene.add(group);
    const visual: RemoteVisual = {
      group,
      body,
      head,
      team,
      name,
      label: sprite,
      labelTexture: texture,
    };
    this.remotes.set(sessionId, visual);
    return visual;
  }

  private removeRemote(sessionId: string): void {
    const visual = this.remotes.get(sessionId);
    if (!visual) return;
    this.scene.remove(visual.group);
    visual.labelTexture.dispose();
    (visual.label.material as THREE.SpriteMaterial).dispose();
    visual.body.geometry.dispose();
    visual.head.geometry.dispose();
    this.remotes.delete(sessionId);
  }

  showShot(payload: unknown, team: number, now: number): void {
    if (!payload || typeof payload !== "object") return;
    const shot = payload as Partial<ShotPayload>;
    if (
      typeof shot.x1 !== "number" ||
      typeof shot.y1 !== "number" ||
      typeof shot.z1 !== "number" ||
      typeof shot.x2 !== "number" ||
      typeof shot.y2 !== "number" ||
      typeof shot.z2 !== "number"
    ) {
      return;
    }
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(
        asNumber(shot.x1),
        asNumber(shot.y1),
        asNumber(shot.z1),
      ),
      new THREE.Vector3(
        asNumber(shot.x2),
        asNumber(shot.y2),
        asNumber(shot.z2),
      ),
    ]);
    const line = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({
        color: teamColor(team),
        transparent: true,
        opacity: 0.9,
      }),
    );
    this.scene.add(line);
    this.tracers.push({ line, expires: now + 90 });
  }

  muzzleFlash(now: number): void {
    this.muzzleUntil = now + 55;
    this.muzzle.visible = true;
  }

  private onResize = () => {
    const stage = this.canvas.parentElement;
    const width = stage?.clientWidth || window.innerWidth;
    const height = stage?.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  render(
    state: ArenaState,
    predict: Predict<ArenaState>,
    selfId: string,
    lookYaw: number,
    lookPitch: number,
    now: number,
  ): void {
    const self = state.players.get(selfId);
    if (self) {
      this.camera.position.set(
        predict.value(self, "x"),
        EYE_HEIGHT,
        predict.value(self, "z"),
      );
    }
    this.camera.rotation.y = lookYaw;
    this.camera.rotation.x = lookPitch;

    const visible = new Set<string>();
    state.players.forEach((player, sessionId) => {
      if (sessionId === selfId) return;
      visible.add(sessionId);
      let visual = this.remotes.get(sessionId);
      if (!visual) {
        visual = this.remoteFor(sessionId, player);
      } else if (visual.name !== player.name) {
        visual.group.remove(visual.label);
        visual.labelTexture.dispose();
        const next = this.makeLabel(player.name || "Player", visual.team);
        visual.label = next.sprite;
        visual.labelTexture = next.texture;
        visual.name = player.name || "Player";
        visual.group.add(next.sprite);
      }
      visual.group.visible = player.alive;
      if (!player.alive) return;
      visual.group.position.set(
        predict.value(player, "x"),
        0,
        predict.value(player, "z"),
      );
      visual.group.rotation.y = predict.value(player, "yaw");
    });
    for (const sessionId of [...this.remotes.keys()]) {
      if (!visible.has(sessionId)) this.removeRemote(sessionId);
    }

    for (let index = this.tracers.length - 1; index >= 0; index -= 1) {
      const tracer = this.tracers[index];
      if (!tracer) continue;
      if (tracer.expires <= now) {
        this.scene.remove(tracer.line);
        tracer.line.geometry.dispose();
        (tracer.line.material as THREE.Material).dispose();
        this.tracers.splice(index, 1);
      }
    }
    this.muzzle.visible = now < this.muzzleUntil;

    this.renderer.render(this.scene, this.camera);
  }
}
