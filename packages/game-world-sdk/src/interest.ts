/**
 * Spatial interest management for a world shard.
 *
 * The grid is deliberately two-dimensional (x/z): worlds may render height, but
 * "who is near me" is a ground-plane question. Entities are bucketed into cells;
 * an observer only ever receives entities within its interest radius. Visibility
 * uses hysteresis so an entity sitting on the edge does not flicker in and out.
 */

export interface Position2D {
  x: number;
  z: number;
}

export interface InterestEntity extends Position2D {
  id: string;
}

export interface InterestGridOptions {
  /** Width/height of a spatial bucket in world units. Defaults to the enter radius. */
  cellSize?: number;
  /** An entity closer than this becomes visible. */
  enterRadius: number;
  /** An already-visible entity stays visible until it is farther than this. Defaults to 1.25x enterRadius. */
  exitRadius?: number;
}

export interface InterestUpdate<T extends InterestEntity> {
  /** Entities visible after this update, in stable id order. */
  visible: T[];
  /** Entities that became visible since the previous update. */
  entered: T[];
  /** Entity ids that left the interest area since the previous update. */
  left: string[];
}

function cellKey(cx: number, cz: number): string {
  return `${cx}:${cz}`;
}

function cellCoords(value: number, cellSize: number): number {
  return Math.floor(value / cellSize);
}

function cellRange(min: number, max: number, cellSize: number): number[] {
  const from = cellCoords(min, cellSize);
  const to = cellCoords(max, cellSize);
  const cells: number[] = [];
  for (let cell = from; cell <= to; cell += 1) cells.push(cell);
  return cells;
}

function distanceSquared(a: Position2D, b: Position2D): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

function validCoordinate(value: number): boolean {
  return Number.isFinite(value);
}

/**
 * A bounded spatial index plus per-observer visibility memory.
 *
 * Call `removeObserver` when a player leaves so the memory cannot grow without
 * bound. The grid never returns more than the entities within the observer's
 * exit radius; all query work is local to the observer's cells.
 */
export class InterestGrid<T extends InterestEntity> {
  readonly enterRadius: number;
  readonly exitRadius: number;
  readonly cellSize: number;

  private readonly cells = new Map<string, Map<string, T>>();
  private readonly entityCells = new Map<string, string>();
  private readonly observers = new Map<string, { position: Position2D; visible: Set<string> }>();

  constructor(options: InterestGridOptions) {
    if (!Number.isFinite(options.enterRadius) || options.enterRadius < 0) {
      throw new Error("interest: enterRadius must be a finite non-negative number");
    }
    const exitRadius = options.exitRadius ?? options.enterRadius * 1.25;
    if (!Number.isFinite(exitRadius) || exitRadius < options.enterRadius) {
      throw new Error("interest: exitRadius must be >= enterRadius");
    }
    this.enterRadius = options.enterRadius;
    this.exitRadius = exitRadius;
    this.cellSize = options.cellSize ?? Math.max(options.enterRadius, 1);
    if (!Number.isFinite(this.cellSize) || this.cellSize <= 0) {
      throw new Error("interest: cellSize must be a positive finite number");
    }
  }

  /** The number of indexed entities. */
  get size(): number {
    return this.entityCells.size;
  }

  /** The number of observers with remembered visibility. */
  get observerCount(): number {
    return this.observers.size;
  }

  /** Insert or move an entity. Rejects non-finite coordinates. */
  upsert(entity: T): void {
    if (!entity.id) throw new Error("interest: entity id must be non-empty");
    if (!validCoordinate(entity.x) || !validCoordinate(entity.z)) {
      throw new Error(`interest: entity ${entity.id} has a non-finite position`);
    }
    const nextCell = cellKey(cellCoords(entity.x, this.cellSize), cellCoords(entity.z, this.cellSize));
    const previousCell = this.entityCells.get(entity.id);
    if (previousCell && previousCell !== nextCell) {
      this.cells.get(previousCell)?.delete(entity.id);
    }
    let bucket = this.cells.get(nextCell);
    if (!bucket) {
      bucket = new Map();
      this.cells.set(nextCell, bucket);
    }
    bucket.set(entity.id, entity);
    this.entityCells.set(entity.id, nextCell);
  }

  /** Remove an entity from the index. Returns whether it existed. */
  remove(id: string): boolean {
    const cell = this.entityCells.get(id);
    if (!cell) return false;
    this.cells.get(cell)?.delete(id);
    this.entityCells.delete(id);
    for (const observer of this.observers.values()) observer.visible.delete(id);
    return true;
  }

  /** Look up an indexed entity. */
  get(id: string): T | undefined {
    const cell = this.entityCells.get(id);
    return cell ? this.cells.get(cell)?.get(id) : undefined;
  }

  /** All indexed entities, ordered by id. Intended for persistence/admin, never per-client sync. */
  all(): T[] {
    return [...this.entityCells.keys()].sort().map((id) => this.get(id)).filter((entity): entity is T => entity !== undefined);
  }

  /**
   * Entities currently within `radius` of a point. This is a pure proximity query
   * with no observer memory, useful for server-side rules (interaction, harvest).
   */
  query(position: Position2D, radius = this.enterRadius): T[] {
    if (!validCoordinate(position.x) || !validCoordinate(position.z) || !Number.isFinite(radius) || radius < 0) {
      return [];
    }
    const limit = Math.min(radius, this.exitRadius);
    const result: T[] = [];
    for (const cx of cellRange(position.x - limit, position.x + limit, this.cellSize)) {
      for (const cz of cellRange(position.z - limit, position.z + limit, this.cellSize)) {
        for (const entity of this.cells.get(cellKey(cx, cz))?.values() ?? []) {
          if (distanceSquared(entity, position) <= limit * limit) result.push(entity);
        }
      }
    }
    return result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * Recompute an observer's visible set. New entities inside `enterRadius`
   * enter; already-visible entities remain until outside `exitRadius`.
   */
  updateObserver(observerId: string, position: Position2D): InterestUpdate<T> {
    if (!validCoordinate(position.x) || !validCoordinate(position.z)) {
      throw new Error("interest: observer position must be finite");
    }
    const state = this.observers.get(observerId) ?? { position, visible: new Set<string>() };
    this.observers.set(observerId, state);
    state.position = position;

    const candidates = new Map<string, T>();
    for (const cx of cellRange(position.x - this.exitRadius, position.x + this.exitRadius, this.cellSize)) {
      for (const cz of cellRange(position.z - this.exitRadius, position.z + this.exitRadius, this.cellSize)) {
        for (const entity of this.cells.get(cellKey(cx, cz))?.values() ?? []) {
          if (entity.id !== observerId) candidates.set(entity.id, entity);
        }
      }
    }

    const enterSq = this.enterRadius * this.enterRadius;
    const exitSq = this.exitRadius * this.exitRadius;
    const next = new Set<string>();
    const entered: T[] = [];
    const visible: T[] = [];

    for (const entity of candidates.values()) {
      const wasVisible = state.visible.has(entity.id);
      const distance = distanceSquared(entity, position);
      const keep = wasVisible ? distance <= exitSq : distance <= enterSq;
      if (!keep) continue;
      next.add(entity.id);
      visible.push(entity);
      if (!wasVisible) entered.push(entity);
    }

    const left: string[] = [];
    for (const id of state.visible) {
      if (!next.has(id)) left.push(id);
    }

    state.visible = next;
    const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    visible.sort(byId);
    entered.sort(byId);
    left.sort();
    return { visible, entered, left };
  }

  /** Drop an observer's visibility memory. Returns its last visible entity ids. */
  removeObserver(observerId: string): string[] {
    const state = this.observers.get(observerId);
    if (!state) return [];
    this.observers.delete(observerId);
    return [...state.visible].sort();
  }

  /** Observable entity ids for an observer, primarily for tests and debugging. */
  visibleIds(observerId: string): string[] {
    return [...(this.observers.get(observerId)?.visible ?? [])].sort();
  }

  /** Remove every entity and observer. */
  clear(): void {
    this.cells.clear();
    this.entityCells.clear();
    this.observers.clear();
  }
}
