/**
 * The builder's 3D view: the environment bundle as the viewer shows it, and over it the
 * plan's robots as their models, at rest or in the posture a live world reports, objects and the edited robot's targets as
 * markers that are picked and dragged by pressing on them, or moved and turned with the
 * handles of the picked one, the robot
 * profile's zones on the table, and a map of the world's axes.
 *
 * A free-place marker slides over the surface below it and turns about the vertical
 * only; while it is dragged, the page tells whether an arm may reach it, which tints it
 * green or red. Once the page asks for it, a dragged object rests on the surface under
 * the pointer: the environment's furniture and floor, the robot's table or another
 * object; otherwise it slides over the horizontal plane through it.
 */

import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import URDFLoader from 'urdf-loader';

import { PerceptionReportKey, PlacedBodyKey, PlannedObjectKey, PlannedRobotKey, PlanStepKey, ReportedObjectKey, ReportedObjectVerdict } from '../../../protocol.js';
import { Bounds } from '../../../scene/bounds.js';
import { MeshLoading } from '../../../scene/mesh-loading.js';
import { SceneLighting } from '../../../scene/scene-lighting.js';
import { SceneLoader } from '../../../scene/scene-loader.js';
import { SceneView } from '../../../scene/scene-view.js';
import { applyLayout, missingBodies } from './environment-layout.js';
import { planePoint, pointerRay } from '../furniture-arranger.js';
import { PlanPose } from './poses.js';
import { SceneAxes } from './scene-axes.js';
import { Footprint, ObjectGrip, STEP_UP, Surfaces } from './surface-place.js';
import { GhostLook, GhostTrail, PreviewPlayback } from './validation-preview.js';

/**
 * What a marker stands for.
 */
export const MarkerKind = Object.freeze({ ROBOT: 'robot', OBJECT: 'object', TARGET: 'target' });

/**
 * What separates the namespaces of a live joint's prefixed name from the joint's name.
 */
const JOINT_NAMESPACE_SEPARATOR = '/';

/**
 * The suffix of an object library model's description.
 */
const DESCRIPTION_SUFFIX = '.urdf';

/**
 * The region shown on an empty floor, in metres.
 */
const FLOOR_REGION = new Bounds([-1, -1, 0], [3, 3, 1.5]);

/**
 * The sizes of the markers, in metres.
 */
const MarkerSize = Object.freeze({
  ROBOT_RADIUS: 0.35,
  ROBOT_HEIGHT: 0.04,
  ARROW_LENGTH: 0.3,
  ARROW_RADIUS: 0.08,
  TARGET_RADIUS: 0.22,
  TARGET_TUBE: 0.025,
  PLACEHOLDER: 0.06,
  LABEL_LIFT: 0.3,
});

/**
 * The height of a robot's name label as a share of the view's height; the label keeps
 * its size on the screen however far the camera is.
 */
const LABEL_SCREEN_HEIGHT = 0.035;

/**
 * How a robot's name label is drawn: the canvas's font size and padding in pixels, and
 * its colours.
 */
const RobotLabel = Object.freeze({
  FONT_SIZE: 48,
  PADDING: 16,
  FONT: '600 48px system-ui, sans-serif',
  TEXT: '#f8fafc',
  BACKGROUND: 'rgba(15, 23, 42, 0.82)',
  EDITED_BACKGROUND: 'rgba(13, 148, 136, 0.92)',
});

/**
 * The colours of the markers.
 */
const MarkerColor = Object.freeze({
  ROBOT: 0x0f766e,
  EDITED_ROBOT: 0x14b8a6,
  OBJECT: 0xd6dde6,
  TARGET: 0x7c3aed,
  PUT_DOWN: 0xf59e0b,
  SELECTION: 0x0ea5e9,
  REACHABLE: 0x16a34a,
  UNREACHABLE: 0xdc2626,
  ZONE: 0x0284c7,
  SEARCH_BOX: 0xf59e0b,
  GROUNDED: 0xffffff,
  TAKEN: 0x16a34a,
  TOO_FAR: 0xdc2626,
  LEFT: 0x94a3b8,
});

/**
 * How a legend entry's swatch is drawn.
 */
export const LegendShape = Object.freeze({
  DISC: 'disc',
  RING: 'ring',
  SOLID: 'solid',
  GHOST: 'ghost',
  AREA: 'area',
  EDGE: 'edge',
  DOT: 'dot',
});

/**
 * @param {number} color A marker colour.
 * @returns {string} The colour as CSS writes it.
 */
const cssColor = (color) => `#${color.toString(16).padStart(6, '0')}`;

/**
 * What each kind of mark the view draws means, in the colours it draws them in, for
 * the legend beside the view: the plan's marks first, then those of a perception report
 * while a run is shown.
 */
export const LEGEND = Object.freeze(
  [
    { color: MarkerColor.EDITED_ROBOT, shape: LegendShape.DISC, label: 'Robot whose plan is edited (teal name tag)' },
    { color: MarkerColor.ROBOT, shape: LegendShape.DISC, label: 'Robot of the plan; greyed while its joint states do not arrive' },
    { color: MarkerColor.OBJECT, shape: LegendShape.SOLID, label: 'Object, in its model\'s or its given colour' },
    { color: MarkerColor.TARGET, shape: LegendShape.RING, label: 'Target pose of a step; the arrow is its heading' },
    { color: MarkerColor.PUT_DOWN, shape: LegendShape.GHOST, label: 'Where a step puts an object down (see-through)' },
    { color: MarkerColor.REACHABLE, shape: LegendShape.RING, label: 'Free-place marker an arm reaches (may still fail validation)' },
    { color: MarkerColor.UNREACHABLE, shape: LegendShape.RING, label: 'Free-place marker the arms cannot reach' },
    { color: MarkerColor.ZONE, shape: LegendShape.AREA, label: 'Zone of the robot profile on the table' },
    { color: GhostLook.COLOR, shape: LegendShape.GHOST, label: 'Validation: path the robot was checked along (see-through, fainter for earlier steps)' },
    { color: GhostLook.FAILED_COLOR, shape: LegendShape.GHOST, label: 'Validation: last pose the robot reached in the step that failed' },
    { color: MarkerColor.SEARCH_BOX, shape: LegendShape.EDGE, label: 'Run: box a detection looked in' },
    { color: MarkerColor.GROUNDED, shape: LegendShape.DOT, label: 'Run: where the step expected the object' },
    { color: MarkerColor.TAKEN, shape: LegendShape.EDGE, label: 'Run: perceived object the step took' },
    { color: MarkerColor.TOO_FAR, shape: LegendShape.EDGE, label: 'Run: perceived object too far from where expected' },
    { color: MarkerColor.LEFT, shape: LegendShape.EDGE, label: 'Run: other perceived object' },
  ].map((entry) => Object.freeze({ ...entry, color: cssColor(entry.color) })),
);

/**
 * The radius, in metres, of the mark where the plan was validated with an object.
 */
const GROUNDED_RADIUS = 0.012;

/**
 * The size, in metres, a reported object is drawn at at least along each axis.
 */
const SMALLEST_REPORTED = 0.01;

/**
 * How see-through a reported object is.
 */
const REPORTED_OPACITY = 0.45;

/**
 * How see-through a zone is.
 */
const ZONE_OPACITY = 0.18;

/**
 * How see-through a put-down target is.
 */
const TARGET_OPACITY = 0.45;

/**
 * How see-through a robot is whose mirrored posture is not live.
 */
const STALE_OPACITY = 0.35;

/**
 * How opaque an object is drawn that the robot's latest look did not see, kept where it
 * was last seen: a little see-through, in its own colours.
 */
const UNSEEN_OPACITY = 0.55;

/**
 * How opaque the picked object is drawn through what hides it, such as furniture it
 * sinks into, so it can be found and dragged out.
 */
const XRAY_OPACITY = 0.45;

/**
 * Segments of the round markers.
 */
const SEGMENTS = 32;

/**
 * How far a pointer may travel between press and release for a click, in pixels.
 */
const CLICK_DISTANCE = 5;

/**
 * The primary mouse button.
 */
const PRIMARY_BUTTON = 0;

/**
 * The events of the handles and the canvas the view listens to.
 */
const ViewEvent = Object.freeze({
  DRAGGING_CHANGED: 'dragging-changed',
  CHANGED: 'change',
  OBJECT_CHANGED: 'objectChange',
  POINTER_DOWN: 'pointerdown',
  POINTER_UP: 'pointerup',
  POINTER_MOVE: 'pointermove',
  POINTER_CANCEL: 'pointercancel',
  CAMERA_MOVE_STARTED: 'start',
});

/**
 * The key a marker's selection is kept under in its object's user data.
 */
const SELECTION_DATA = 'planSelection';

/**
 * What a press of the primary button in the view grabs.
 */
export const PressTarget = Object.freeze({ HANDLE: 'handle', MARKER: 'marker', CAMERA: 'camera' });

/**
 * @param {boolean} onHandle Whether the press hit a handle of the picked marker.
 * @param {Selection|null} marker The marker under the pointer, or null.
 * @returns {string} The `PressTarget` the press grabs: a handle first, else the marker
 *   under the pointer, picked or not, else the camera.
 */
export function pressTarget(onHandle, marker) {
  if (onHandle) return PressTarget.HANDLE;
  return marker === null ? PressTarget.CAMERA : PressTarget.MARKER;
}

/**
 * @param {Array<Selection>} hits The markers under the pointer, nearest first.
 * @param {Selection|null} picked The picked marker, or null.
 * @returns {Selection|null} The marker a press grabs: the picked one wherever it lies
 *   along the pointer, else the nearest object or target, else the nearest robot, so
 *   that a robot's arm in front of an object does not hide the object; null for none.
 */
export function preferredMarker(hits, picked) {
  return hits.find((hit) => hit.equals(picked)) ?? hits.find((hit) => hit.kind !== MarkerKind.ROBOT) ?? hits[0] ?? null;
}

/**
 * A marker pressed and dragged over the horizontal plane through it: it keeps the spot
 * where it was gripped under the pointer, and moves only once the pointer left the
 * distance of a click, so a press without a drag only picks it.
 */
export class MarkerDrag {
  /**
   * The dragged marker.
   * @type {Selection}
   */
  selection;

  /**
   * From the gripped spot to the marker's position, in metres.
   * @type {Array<number>}
   */
  #offset;

  /**
   * Where the pointer was pressed, in pixels.
   * @type {{x: number, y: number}}
   */
  #press;

  /**
   * Whether the marker moved.
   * @type {boolean}
   */
  #moved = false;

  /**
   * @param {Selection} selection The pressed marker.
   * @param {Array<number>} position Its horizontal position, `[x, y]`.
   * @param {Array<number>} grip Where the press hit the plane through it, `[x, y]`.
   * @param {{x: number, y: number}} press Where the pointer was pressed, in pixels.
   */
  constructor(selection, position, grip, press) {
    this.selection = selection;
    this.#offset = [position[0] - grip[0], position[1] - grip[1]];
    this.#press = press;
  }

  /**
   * @param {Array<number>} point Where the pointer meets the plane now, `[x, y]`.
   * @param {{x: number, y: number}} pointer Where the pointer is, in pixels.
   * @returns {Array<number>|null} The marker's horizontal position, or null while the
   *   pointer has not left the distance of a click yet.
   */
  follow(point, pointer) {
    if (!this.leftClick(pointer)) return null;
    return [point[0] + this.#offset[0], point[1] + this.#offset[1]];
  }

  /**
   * @param {{x: number, y: number}} pointer Where the pointer is, in pixels.
   * @returns {boolean} Whether the pointer left the distance of a click since the
   *   press, now or before.
   */
  leftClick(pointer) {
    this.#moved ||= Math.hypot(pointer.x - this.#press.x, pointer.y - this.#press.y) > CLICK_DISTANCE;
    return this.#moved;
  }

  /**
   * @returns {boolean} Whether the marker moved.
   */
  get moved() {
    return this.#moved;
  }
}

// %% selection

/**
 * A marker the person picked: a robot, an object, or a pose field of a step.
 */
export class Selection {
  /**
   * @param {string} kind A `MarkerKind` value.
   * @param {string} identifier The identity of the robot, object or step.
   * @param {string|null=} field The pose field of a step's target, else null.
   */
  constructor(kind, identifier, field = null) {
    /**
     * What the marker stands for.
     * @type {string}
     */
    this.kind = kind;
    /**
     * The identity of the robot, object or step.
     * @type {string}
     */
    this.identifier = identifier;
    /**
     * The pose field of a step's target, else null.
     * @type {string|null}
     */
    this.field = field;
  }

  /**
   * @param {Selection|null} other Another selection.
   * @returns {boolean} Whether both pick the same marker.
   */
  equals(other) {
    return other !== null && other.key === this.key;
  }

  /**
   * @returns {string} The marker's key among all markers.
   */
  get key() {
    return this.field === null ? `${this.kind}:${this.identifier}` : `${this.kind}:${this.identifier}:${this.field}`;
  }
}

/**
 * Whether the view frames the scene once more when the first robot model is loaded: the
 * view is framed before the model is there, so it would show the disc standing in for
 * the robot, close up, unless the person moved the camera meanwhile.
 */
export class FirstFraming {
  /**
   * Whether the scene was framed on a loaded model, or the person moved the camera.
   * @type {boolean}
   */
  #settled = false;

  /**
   * Note that the person moved the camera, which no loaded model reframes then.
   */
  notePersonMoved() {
    this.#settled = true;
  }

  /**
   * @returns {boolean} Whether the view frames the scene now that a robot model is
   *   loaded: for the first model only, and only while the camera was not moved.
   */
  frameOnModelLoaded() {
    const frame = !this.#settled;
    this.#settled = true;
    return frame;
  }
}

/**
 * What the view frames: an environment the size of a room whole, but in one larger than
 * a room, such as a scanned building, the robots and objects of the plan with the table
 * around them, where the person works.
 */
export class WorkAreaFraming {
  /**
   * The longest horizontal side, in metres, of an environment still framed whole.
   * @type {number}
   */
  static LARGEST_ROOM = 12;

  /**
   * How far, in metres, the framed work area reaches beyond the plan's markers on the
   * floor, so the table they stand at is in view.
   * @type {number}
   */
  static MARGIN = 0.6;

  /**
   * @param {Bounds|null} environment The shown environment's bounds, or null.
   * @param {Bounds|null} markers The bounds of the plan's markers, or null.
   * @returns {Bounds|null} What to frame; null when there is neither.
   */
  static bounds(environment, markers) {
    if (environment === null || markers === null) return environment ?? markers;
    const [width, depth] = environment.size();
    if (Math.max(width, depth) <= WorkAreaFraming.LARGEST_ROOM) return environment;
    const margin = WorkAreaFraming.MARGIN;
    return new Bounds([markers.min[0] - margin, markers.min[1] - margin, markers.min[2]], [markers.max[0] + margin, markers.max[1] + margin, markers.max[2]]);
  }
}

/**
 * @param {string} url The URL of an object model's mesh or, for a library model, its URDF.
 * @param {string} model The model's identifier.
 * @returns {Promise<THREE.Object3D>} The model's mesh, or a library model's links as its
 *   URDF describes them at rest, once every mesh they name arrived.
 */
export function loadObjectModel(url, model) {
  const manager = new THREE.LoadingManager();
  const loading = new MeshLoading(manager, () => {});
  return model.toLowerCase().endsWith(DESCRIPTION_SUFFIX) ? loadDescription(url, manager, loading) : loading.load(url);
}

/**
 * @param {string} url A URDF.
 * @param {THREE.LoadingManager} manager Tracks the loader's requests.
 * @param {MeshLoading} loading Loads the meshes the URDF names.
 * @returns {Promise<THREE.Object3D>} The described links at rest, once every mesh they
 *   name arrived: the loader hands the links over before, and markers copy them.
 */
function loadDescription(url, manager, loading) {
  const meshesLoaded = new Promise((resolve) => {
    manager.onLoad = resolve;
  });
  const loader = new URDFLoader(manager);
  loader.parseCollision = false;
  loader.loadMeshCb = (meshUrl, _manager, material, done) => {
    loading.load(meshUrl, material).then((mesh) => done(mesh), (error) => done(null, error));
  };
  return loader.loadAsync(url).then((model) => meshesLoaded.then(() => model));
}

/**
 * How an object's marker is coloured: a library model in the colours its URDF gives it,
 * unless the plan or a perception names one colour for the object, and a put-down target
 * see-through.
 */
export class ObjectPaint {
  /**
   * @param {string} model The object model's identifier.
   * @param {string|null} color The object's colour, or null for the model's own.
   * @param {boolean} ghost Whether the marker is a see-through put-down target.
   */
  constructor(model, color, ghost) {
    /**
     * Whether the model keeps the materials its URDF describes.
     * @type {boolean}
     */
    this.ownColors = !ghost && color === null && model.toLowerCase().endsWith(DESCRIPTION_SUFFIX);
    /**
     * Whether the marker is a see-through put-down target, which casts no shadow.
     * @type {boolean}
     */
    this.ghost = ghost;
    /**
     * The material of every mesh not in its own colours, and of the placeholder.
     * @type {THREE.MeshStandardMaterial}
     */
    this.material = new THREE.MeshStandardMaterial({
      color: ghost ? MarkerColor.PUT_DOWN : (color ?? MarkerColor.OBJECT),
      transparent: ghost,
      opacity: ghost ? TARGET_OPACITY : 1,
    });
  }

  /**
   * Colour a copy of the model's meshes; a mesh in its own colours gets a material of its
   * own, so tinting one marker leaves the other copies alone.
   * @param {THREE.Object3D} copy The copy.
   */
  paint(copy) {
    copy.traverse((child) => {
      if (!child.isMesh) return;
      child.material = this.ownColors ? child.material.clone() : this.material;
      child.castShadow = !this.ghost;
    });
  }
}

/**
 * What the view reports to the page.
 */
export class PlanSceneListeners {
  /**
   * @param {function(Selection|null): void} onPick Called when a click picks a marker or
   *   nothing.
   * @param {function(Selection, Array<number>): void} onPlace Called when a handle drag
   *   ends, with the marker's new pose.
   * @param {function(Error): void} onError Called when the environment or a mesh cannot
   *   be shown.
   * @param {function(Selection, Array<number>): ({pose: Array<number>, reachable: (boolean|null)}|null)=} onMove
   *   Called while a free-place marker is dragged, with its pose; answers where it
   *   rests and whether an arm may reach it, or null to leave it as dragged.
   */
  constructor(onPick, onPlace, onError, onMove = () => null) {
    /**
     * Called when a click picks a marker or nothing.
     * @type {function(Selection|null): void}
     */
    this.onPick = onPick;
    /**
     * Called when a handle drag ends.
     * @type {function(Selection, Array<number>): void}
     */
    this.onPlace = onPlace;
    /**
     * Called when the environment or a mesh cannot be shown.
     * @type {function(Error): void}
     */
    this.onError = onError;
    /**
     * Called while a free-place marker is dragged.
     * @type {function(Selection, Array<number>): ({pose: Array<number>, reachable: (boolean|null)}|null)}
     */
    this.onMove = onMove;
  }
}

/**
 * What the page lays over the plan's markers: the zones on the table and whether an
 * arm may reach each free-place marker.
 */
export class SceneOverlay {
  /**
   * @param {Array<{identifier: string, label: string, corners: Array<Array<number>>}>} zones
   *   The zones' corners in world coordinates.
   * @param {Map<string, boolean|null>} reachable Whether an arm may reach each
   *   free-place marker, by its selection's key; null while it is not known.
   * @param {Object|null} perception The `PerceptionReport` whose box, validated spot
   *   and reported objects are drawn, or null for none.
   * @param {Set<string>} fixed The selection keys of the markers that cannot be moved
   *   or turned, such as the real robot's.
   */
  constructor(zones = [], reachable = new Map(), perception = null, fixed = new Set()) {
    /**
     * The zones' corners in world coordinates.
     * @type {Array<{identifier: string, label: string, corners: Array<Array<number>>}>}
     */
    this.zones = zones;
    /**
     * Whether an arm may reach each free-place marker, by its selection's key.
     * @type {Map<string, boolean|null>}
     */
    this.reachable = reachable;
    /**
     * The perception report drawn, or null.
     * @type {Object|null}
     */
    this.perception = perception;
    /**
     * The selection keys of the markers that cannot be moved or turned.
     * @type {Set<string>}
     */
    this.fixed = fixed;
  }
}

// %% view

export class PlanScene {
  /**
   * The viewer's 3D view.
   * @type {SceneView}
   */
  #view;

  /**
   * The lights of the view.
   * @type {SceneLighting}
   */
  #lighting = new SceneLighting();

  /**
   * Loads the environment bundle.
   * @type {SceneLoader}
   */
  #loader;

  /**
   * The shown environment, or null.
   * @type {import('../../../scene/scene-loader.js').LoadedScene|null}
   */
  #environment = null;

  /**
   * The name of the shown environment, or null.
   * @type {string|null}
   */
  #environmentName = null;

  /**
   * Cancels loading an environment another one replaced.
   * @type {AbortController|null}
   */
  #loading = null;

  /**
   * The markers, above the environment.
   * @type {THREE.Group}
   */
  #markers = new THREE.Group();

  /**
   * Each marker by its selection's key.
   * @type {Map<string, THREE.Object3D>}
   */
  #byKey = new Map();

  /**
   * The zones on the table, below the markers.
   * @type {THREE.Group}
   */
  #zones = new THREE.Group();

  /**
   * The zones shown, as JSON, so they are drawn again only when they change.
   * @type {string}
   */
  #zoneSignature = '';

  /**
   * The box a detection looked in, where the plan was validated with its object and
   * every object perception reported for it.
   * @type {THREE.Group}
   */
  #perception = new THREE.Group();

  /**
   * The perception report drawn, as JSON, so it is drawn again only when it changes.
   * @type {string}
   */
  #perceptionSignature = 'null';

  /**
   * Each object model's mesh once loaded, by model, copied for every object.
   * @type {Map<string, Promise<THREE.Object3D>>}
   */
  #meshes = new Map();

  /**
   * The URL of an object model's mesh.
   * @type {function(string): string}
   */
  #objectUrl;

  /**
   * Each robot model's links at rest once loaded, by model, copied for every robot.
   * @type {Map<string, Promise<THREE.Object3D>>}
   */
  #robotModels = new Map();

  /**
   * Whether a loaded robot model frames the view once more.
   * @type {FirstFraming}
   */
  #firstFraming = new FirstFraming();

  /**
   * The URL of a robot model's URDF.
   * @type {function(string): string}
   */
  #robotUrl;

  /**
   * What the view reports.
   * @type {PlanSceneListeners}
   */
  #listeners;

  /**
   * The world's axes at the origin and in the view's corner.
   * @type {SceneAxes}
   */
  #axes;

  /**
   * The handles on the selected marker.
   * @type {TransformControls}
   */
  #handles;

  /**
   * The selected marker, or null.
   * @type {Selection|null}
   */
  #selection = null;

  /**
   * The selection keys of the markers that cannot be moved or turned.
   * @type {Set<string>}
   */
  #fixed = new Set();

  /**
   * Where the pointer was pressed, or null.
   * @type {{x: number, y: number, onHandle: boolean}|null}
   */
  #press = null;

  /**
   * The marker pressed and dragged right now, with the height of the plane it moves
   * in, or, for an object, its grip on the surfaces it rests on; null while none is.
   * @type {{drag: MarkerDrag, height: number, grip: (ObjectGrip|null)}|null}
   */
  #drag = null;

  /**
   * Whether a dragged object rests on the surface under the pointer, rather than
   * sliding over the horizontal plane through it.
   * @type {boolean}
   */
  #onSurfaces = false;

  /**
   * The tops the page says hold objects besides the shown meshes, such as the robot's
   * own table, as meshes that are not drawn.
   * @type {Array<THREE.Mesh>}
   */
  #supports = [];

  /**
   * Settles once the environment shown last is loaded or failed.
   * @type {Promise<void>}
   */
  #environmentShown = Promise.resolve();

  /**
   * The see-through copy of the picked object drawn over everything, or null.
   * @type {THREE.Group|null}
   */
  #xray = null;

  /**
   * The canvas listeners, to remove them again.
   * @type {Array<[string, function(Event): void]>}
   */
  #canvasListeners = [];

  /**
   * Plays the steps of the validation the page waits for.
   * @type {PreviewPlayback}
   */
  #playback = new PreviewPlayback();

  /**
   * The ghosts the validation's steps left.
   * @type {GhostTrail}
   */
  #ghosts = new GhostTrail();

  /**
   * Where the validation played last stands the robot and the objects, which the
   * markers show over the plan's poses; null while none plays.
   * @type {import('./validation-preview.js').PlayedMoment|null}
   */
  #played = null;

  /**
   * Whether the ghosts know where the robot's links stood before the first step.
   * @type {boolean}
   */
  #startNoted = false;

  /**
   * What {@link show} was handed last, to show it again once the robot returns.
   * @type {Array<*>|null}
   */
  #shownLast = null;

  /**
   * The position each joint the validation's playback turned had before, by robot
   * model and joint name, so the robot returns to it.
   * @type {Map<THREE.Object3D, Map<string, number>>}
   */
  #turnedJoints = new Map();

  /**
   * @param {Document} document A document.
   * @returns {boolean} Whether its browser can show the 3D view.
   */
  static isAvailable(document) {
    return Boolean(document.createElement('canvas').getContext?.('webgl2'));
  }

  /**
   * @param {HTMLElement} container The element the view fills.
   * @param {import('../../../core/viewer-api.js').ViewerApi} api The viewer's routes.
   * @param {function(string): string} objectUrl The URL of an object model's mesh.
   * @param {function(string): string} robotUrl The URL of a robot model's URDF.
   * @param {PlanSceneListeners} listeners What the view reports.
   */
  constructor(container, api, objectUrl, robotUrl, listeners) {
    this.#objectUrl = objectUrl;
    this.#robotUrl = robotUrl;
    this.#listeners = listeners;
    this.#loader = new SceneLoader(api);
    this.#view = new SceneView(container);
    this.#view.scene.add(this.#lighting.group, this.#zones, this.#perception, this.#markers, this.#ghosts.group);
    this.#axes = new SceneAxes(this.#view, container.ownerDocument);
    this.#showFloor();
    this.#view.controls.addEventListener(ViewEvent.CAMERA_MOVE_STARTED, () => this.#firstFraming.notePersonMoved());
    this.#handles = new TransformControls(this.#view.camera, this.#view.renderer.domElement);
    this.#handles.addEventListener(ViewEvent.DRAGGING_CHANGED, (event) => {
      this.#view.controls.enabled = !event.value;
      if (!event.value) this.#placed();
    });
    this.#handles.addEventListener(ViewEvent.CHANGED, () => this.#view.requestRender());
    this.#handles.addEventListener(ViewEvent.OBJECT_CHANGED, () => this.#moved());
    this.#view.scene.add(this.#handles.getHelper());
    // the handles listened first, so they tell whether this press grabbed one of them
    this.#listenOnCanvas(ViewEvent.POINTER_DOWN, (event) => this.#pressed(event));
    this.#listenOnCanvas(ViewEvent.POINTER_MOVE, (event) => this.#dragTo(event));
    this.#listenOnCanvas(ViewEvent.POINTER_UP, (event) => (this.#drag ? this.#endDrag() : this.#pick(event)));
    this.#listenOnCanvas(ViewEvent.POINTER_CANCEL, () => this.#drag && this.#endDrag());
    this.#view.start((seconds) => this.#playValidation(seconds));
  }

  /**
   * Show an environment bundle, or an empty floor; the bodies a person moved stand
   * where the layout keeps them.
   * @param {string|null} name The bundle's name, or null.
   * @param {Object|null=} layout The bundle's `EnvironmentLayout`, or that of the bundle
   *   it was cut from, which moves the bodies the cut shares with it; or null.
   * @param {function(number, number): void=} onProgress Called with the loaded and the
   *   requested files of the bundle.
   * @returns {Promise<void>} Settles once the environment is shown or failed.
   */
  showEnvironment(name, layout = null, onProgress = () => {}) {
    this.#environmentShown = this.#showEnvironment(name, layout, onProgress);
    return this.#environmentShown;
  }

  /**
   * @param {string|null} name The bundle's name, or null.
   * @param {Object|null} layout The bundle's `EnvironmentLayout`, or null.
   * @param {function(number, number): void} onProgress Called with the loaded and the
   *   requested files of the bundle.
   * @returns {Promise<void>} Settles once the environment is shown or failed.
   */
  async #showEnvironment(name, layout, onProgress) {
    this.#loading?.abort();
    this.#environment?.dispose();
    this.#environment = null;
    this.#environmentName = null;
    if (name === null) {
      this.#view.content.clear();
      this.#showFloor();
      return;
    }
    const loading = (this.#loading = new AbortController());
    const loaded = await this.#loader.load(name, this.#view, this.#lighting, loading.signal, onProgress).catch((error) => {
      if (!loading.signal.aborted) this.#listeners.onError(error);
      return null;
    });
    if (!loaded || loading.signal.aborted) return;
    this.#environment = loaded;
    this.#environmentName = name;
    const missing = missingBodies(layout, name, applyLayout(loaded.models.environmentModels(), layout));
    if (missing.length) this.#listeners.onError(new Error(`The moved furniture ${missing.join(', ')} is not in ${name}; reset the layout in Scene.`));
    this.#view.requestRender();
  }

  /**
   * Move the furniture of the shown environment from one layout to another, in place:
   * the bodies the first moved go back where the bundle places them, then the second's
   * stand where it keeps them.
   * @param {string} name The environment's bundle.
   * @param {Object|null} before The layout it is shown with, or null.
   * @param {Object|null} after The layout to show it with, or null.
   * @returns {boolean} Whether that environment is shown, so its furniture moved; else
   *   it has to be shown anew.
   */
  arrange(name, before, after) {
    if (this.#environment === null || this.#environmentName !== name) return false;
    const models = this.#environment.models.environmentModels();
    applyLayout(models, before, PlacedBodyKey.ORIGINAL);
    applyLayout(models, after);
    this.#view.requestRender();
    return true;
  }

  /**
   * Show the plan's robots and objects, and the edited robot's targets; poses the live
   * world reports win over the plan's while it runs.
   * @param {import('./plan-state.js').PlanState} state The plan.
   * @param {{objects: Map<string, Array<number>>, robots: Map<string, Array<number>>, postures: Map<string, Object<string, number>>=, colors: Map<string, string>=, stale: Set<string>=, unseen: Set<string>=}=} live
   *   The live world's poses by the plan's identities, each robot's joint positions by
   *   prefixed joint name, the colors objects were perceived in, the robots whose
   *   posture is not live, which are greyed, and the objects the robot's latest look
   *   did not see, which are drawn a little see-through.
   * @param {SceneOverlay=} overlay The zones and whether each free-place marker is
   *   reached.
   */
  show(state, live = { objects: new Map(), robots: new Map() }, overlay = new SceneOverlay()) {
    this.#shownLast = [state, live, overlay];
    const postures = live.postures ?? new Map();
    const colors = live.colors ?? new Map();
    const stale = live.stale ?? new Set();
    const unseen = live.unseen ?? new Set();
    this.#fixed = overlay.fixed;
    this.#showZones(overlay.zones);
    this.#showPerception(overlay.perception);
    const wanted = new Map();
    const want = (selection, pose, signature, grounded, build, slides = false) => wanted.set(selection.key, { selection, pose, signature, grounded, build, slides });
    const edited = state.activeRobot()?.[PlannedRobotKey.IDENTIFIER];
    for (const robot of state.robots()) {
      const identifier = robot[PlannedRobotKey.IDENTIFIER];
      const isEdited = identifier === edited;
      const color = isEdited ? MarkerColor.EDITED_ROBOT : MarkerColor.ROBOT;
      const label = robot[PlannedRobotKey.LABEL];
      const model = robot[PlannedRobotKey.MODEL];
      want(new Selection(MarkerKind.ROBOT, identifier), live.robots.get(identifier) ?? robot[PlannedRobotKey.POSE], `${model}${color}${label}`, true, () => this.#robotMarker(model, color, label, isEdited));
    }
    for (const item of state.objects()) {
      const identifier = item[PlannedObjectKey.IDENTIFIER];
      const model = item[PlannedObjectKey.MODEL];
      const color = colors.get(identifier) ?? item[PlannedObjectKey.COLOR] ?? null;
      want(new Selection(MarkerKind.OBJECT, identifier), live.objects.get(identifier) ?? item[PlannedObjectKey.POSE], `${model}${color}`, false, () => this.#objectMarker(model, color, false));
    }
    for (const step of state.steps()) {
      for (const target of state.targets(step)) {
        const selection = new Selection(MarkerKind.TARGET, step[PlanStepKey.IDENTIFIER], target.field);
        const putDown = state.objects().find((item) => item[PlannedObjectKey.IDENTIFIER] === target.object);
        const slides = Boolean(target.marker);
        if (!putDown) {
          want(selection, target.pose, `${MarkerKind.TARGET}${slides}`, slides, () => this.#targetMarker(), slides);
          continue;
        }
        const model = putDown[PlannedObjectKey.MODEL];
        want(selection, target.pose, `${model}${slides}`, slides, () => this.#objectMarker(model, null, true), slides);
      }
    }
    for (const [key, marker] of this.#byKey) {
      if (wanted.get(key)?.signature === marker.userData.signature) continue;
      this.#markers.remove(marker);
      this.#byKey.delete(key);
    }
    for (const [key, entry] of wanted) {
      if (!this.#byKey.has(key)) {
        const marker = entry.build();
        marker.userData[SELECTION_DATA] = entry.selection;
        marker.userData.signature = entry.signature;
        marker.userData.grounded = entry.grounded;
        marker.userData.slides = entry.slides;
        this.#byKey.set(key, marker);
        this.#markers.add(marker);
      }
      const marker = this.#byKey.get(key);
      if (!this.#isDragged(marker)) {
        this.#pose(marker, entry.pose);
        if (entry.slides) PlanScene.#tint(marker, overlay.reachable.get(key) ?? null);
      }
      if (entry.selection.kind === MarkerKind.ROBOT) {
        marker.userData.posture = postures.get(entry.selection.identifier) ?? {};
        marker.userData.stale = stale.has(entry.selection.identifier);
        PlanScene.#bend(marker);
        PlanScene.#grey(marker);
      }
      if (entry.selection.kind === MarkerKind.OBJECT) {
        marker.userData.unseen = unseen.has(entry.selection.identifier);
        PlanScene.#fade(marker);
      }
    }
    if (this.#played) this.#showMoment(this.#played);
    this.select(this.#selection && this.#byKey.has(this.#selection.key) ? this.#selection : null);
    this.#view.requestRender();
  }

  // %% watching a validation

  /**
   * Begin playing a validation: the ghosts of the one before go, and the steps
   * {@link takeValidationMotion} hands over play one after another.
   */
  startValidationPreview() {
    this.#playback.restart();
    this.#ghosts.begin(null);
    this.#startNoted = false;
    this.#view.requestRender();
  }

  /**
   * @param {Array<Object>} motions The `StepMotion`s of the validation's steps grounded
   *   since, to play after those handed over before.
   */
  takeValidationMotion(motions) {
    this.#playback.enqueue(motions);
  }

  /**
   * Say the validation ended: once its steps are played, the robot and the objects
   * return to where the plan stands them, and the ghosts stay.
   */
  endValidationPreview() {
    this.#playback.end();
  }

  /**
   * Remove the ghosts and stop playing, as the plan changed since its validation.
   */
  clearValidationTrail() {
    if (this.#ghosts.size === 0 && !this.#playback.busy) return;
    this.#ghosts.clear();
    this.#playback.restart();
    this.#playback.end();
    this.#view.requestRender();
  }

  /**
   * @param {boolean} shown Whether the ghosts are drawn.
   */
  showValidationTrail(shown) {
    this.#ghosts.show(shown);
    this.#view.requestRender();
  }

  /**
   * Play the validation on for a frame's time: pose the robot and the objects, and leave
   * the ghosts due.
   * @param {number} seconds The time since the previous frame.
   * @returns {boolean} Whether the view changed.
   */
  #playValidation(seconds) {
    const played = this.#playback.advance(seconds);
    if (!played) return false;
    for (const ghost of played.ghosts) {
      const robot = this.#showMoment(ghost.moment);
      const carried = [...ghost.carried].map((identifier) => this.#byKey.get(new Selection(MarkerKind.OBJECT, identifier).key)).filter(Boolean);
      this.#ghosts.add(robot, carried, ghost.step, ghost.failed);
    }
    if (played.returned) {
      this.#played = null;
      for (const [model, joints] of this.#turnedJoints) for (const [joint, position] of joints) model.setJointValue(joint, position);
      this.#turnedJoints.clear();
      if (this.#shownLast) this.show(...this.#shownLast);
      return true;
    }
    if (played.moment) {
      this.#played = played.moment;
      this.#showMoment(played.moment);
    }
    return true;
  }

  /**
   * Note the position each joint a moment turns has before the playback first turns it.
   * @param {THREE.Object3D|undefined} model A robot's model.
   * @param {Object<string, number>} posture The moment's joint positions by prefixed name.
   */
  #noteTurnedJoints(model, posture) {
    if (!model?.joints) return;
    if (!this.#turnedJoints.has(model)) this.#turnedJoints.set(model, new Map());
    const noted = this.#turnedJoints.get(model);
    for (const name of Object.keys(posture)) {
      const joint = name.split(JOINT_NAMESPACE_SEPARATOR).at(-1);
      if (model.joints[joint] && !noted.has(joint)) noted.set(joint, model.joints[joint].angle ?? 0);
    }
  }

  /**
   * Stand the robot and the objects as a moment of the validation does.
   * @param {import('./validation-preview.js').PlayedMoment} moment The moment.
   * @returns {THREE.Object3D|null} The robot's marker, or null without one.
   */
  #showMoment(moment) {
    const robot = this.#byKey.get(new Selection(MarkerKind.ROBOT, moment.robot).key) ?? null;
    if (robot && !this.#startNoted && robot.userData.model) {
      // the links standing where the plan starts never show as ghosts
      this.#ghosts.noteStart(robot);
      this.#startNoted = true;
    }
    if (robot) {
      if (moment.pose) this.#pose(robot, moment.pose);
      this.#noteTurnedJoints(robot.userData.model, moment.posture);
      robot.userData.posture = { ...(robot.userData.posture ?? {}), ...moment.posture };
      PlanScene.#bend(robot);
    }
    for (const [identifier, pose] of moment.objects) {
      const marker = this.#byKey.get(new Selection(MarkerKind.OBJECT, identifier).key);
      if (marker) this.#pose(marker, pose);
    }
    return robot;
  }

  /**
   * @param {Selection|null} selection The marker to put the handles on, or null.
   */
  select(selection) {
    this.#selection = selection;
    const marker = selection && this.#byKey.get(selection.key);
    if (marker && selection.kind === MarkerKind.OBJECT && !marker.userData.ghost) {
      if (this.#xray?.userData.marker !== marker) this.#showXray(marker);
    } else this.#hideXray();
    if (!marker || this.#fixed.has(selection.key)) {
      this.#handles.detach();
      this.#view.requestRender();
      return;
    }
    if (this.#handles.object !== marker) this.#handles.attach(marker);
    this.#applyMode();
  }

  /**
   * Look at the shown environment, or at the robot's work area in one larger than a
   * room (see {@link WorkAreaFraming}), or at the markers on an empty floor.
   */
  frame() {
    const bounds = WorkAreaFraming.bounds(this.#view.contentBounds(), this.#markerBounds()) ?? FLOOR_REGION;
    this.#view.frame(bounds);
  }

  /**
   * Look at a box chosen by the page, such as a table top, and keep looking at it: a
   * robot model loaded afterwards does not frame the view again, as after the person
   * moved the camera.
   * @param {Bounds|{min: Array<number>, max: Array<number>}} bounds The box, in metres
   *   in the scene's frame.
   * @param {Array<number>=} direction Where from the camera looks at it, as a direction
   *   in the scene's frame from the box's centre; the view's usual one by default.
   */
  frameOn(bounds, direction = undefined) {
    this.#firstFraming.notePersonMoved();
    this.#view.frame(bounds instanceof Bounds ? bounds : new Bounds(bounds.min, bounds.max), direction);
  }

  /**
   * @returns {{position: Array<number>, target: Array<number>}} Where the camera stands
   *   and what it looks at, which {@link lookFrom} goes back to.
   */
  viewpoint() {
    return { position: this.#view.camera.position.toArray(), target: this.#view.controls.target.toArray() };
  }

  /**
   * Look from a viewpoint {@link viewpoint} answered, as the person left it.
   * @param {{position: Array<number>, target: Array<number>}} viewpoint The viewpoint.
   */
  lookFrom(viewpoint) {
    this.#firstFraming.notePersonMoved();
    this.#view.camera.position.fromArray(viewpoint.position);
    this.#view.controls.target.fromArray(viewpoint.target);
    this.#view.controls.update();
    this.#view.requestRender();
  }

  /**
   * Look at the plan's markers.
   */
  frameMarkers() {
    this.#view.frame(this.#markerBounds() ?? FLOOR_REGION);
  }

  /**
   * Stop rendering and release the view, the handles and the environment.
   */
  dispose() {
    this.#loading?.abort();
    this.#environment?.dispose();
    for (const [type, listener] of this.#canvasListeners) this.#view.renderer.domElement.removeEventListener(type, listener);
    this.#handles.detach();
    this.#handles.dispose();
    this.#axes.dispose();
    this.#view.dispose();
  }

  // %% markers

  /**
   * @param {string} model The robot model's name.
   * @param {number} color The disc's colour.
   * @param {string} label The robot's name.
   * @param {boolean} edited Whether its plan is the one edited.
   * @returns {THREE.Group} A robot: its model at rest with its name above it; a disc
   *   with an arrow along its heading until the model is loaded, and for a model whose
   *   description is not installed.
   */
  #robotMarker(model, color, label, edited) {
    const material = new THREE.MeshStandardMaterial({ color });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(MarkerSize.ROBOT_RADIUS, MarkerSize.ROBOT_RADIUS, MarkerSize.ROBOT_HEIGHT, SEGMENTS), material);
    disc.rotation.x = Math.PI / 2;
    disc.position.z = MarkerSize.ROBOT_HEIGHT / 2;
    const arrow = this.#arrow(material);
    arrow.position.z = MarkerSize.ROBOT_HEIGHT;
    const name = this.#nameLabel(label, edited);
    const group = new THREE.Group();
    group.add(disc, arrow, name);
    // a robot whose description is not installed keeps its disc, which is no error
    this.#robotModel(model).then(
      (links) => {
        const copy = links.clone();
        copy.traverse((child) => {
          child.castShadow = child.isMesh;
        });
        group.remove(disc, arrow);
        group.add(copy);
        group.userData.model = copy;
        PlanScene.#bend(group);
        group.userData.greyed = false;
        PlanScene.#grey(group);
        name.position.z = new THREE.Box3().setFromObject(copy).max.z + MarkerSize.LABEL_LIFT;
        if (this.#firstFraming.frameOnModelLoaded()) this.frame();
        this.#view.requestRender();
      },
      () => {},
    );
    return group;
  }

  /**
   * Put a robot's model into the posture its marker holds: each joint the posture
   * names, by its name after the robot's namespace, that the model has.
   * @param {THREE.Object3D} marker A robot's marker.
   */
  static #bend(marker) {
    const model = marker.userData.model;
    if (!model?.setJointValue) return;
    for (const [name, position] of Object.entries(marker.userData.posture ?? {})) {
      const joint = name.split(JOINT_NAMESPACE_SEPARATOR).at(-1);
      if (model.joints?.[joint]) model.setJointValue(joint, position);
    }
  }

  /**
   * Grey a robot whose marker says its posture is not live, see-through and colourless,
   * and give it its own materials back once it is live again.
   * @param {THREE.Object3D} marker A robot's marker.
   */
  static #grey(marker) {
    const stale = Boolean(marker.userData.stale);
    if (Boolean(marker.userData.greyed) === stale) return;
    marker.userData.greyed = stale;
    marker.traverse((child) => {
      if (!child.isMesh) return;
      if (!stale) {
        if (!child.userData.liveMaterial) return;
        for (const material of [child.material].flat()) material.dispose();
        child.material = child.userData.liveMaterial;
        delete child.userData.liveMaterial;
        return;
      }
      child.userData.liveMaterial ??= child.material;
      const grey = (material) => {
        const copy = material.clone();
        copy.transparent = true;
        copy.opacity = STALE_OPACITY;
        copy.color?.setScalar((copy.color.r + copy.color.g + copy.color.b) / 3);
        return copy;
      };
      child.material = Array.isArray(child.material) ? child.material.map(grey) : grey(child.material);
    });
  }

  /**
   * Draw an object whose marker says the latest look did not see it a little
   * see-through in its own colours, and opaque again once it is seen.
   * @param {THREE.Object3D} marker An object's marker.
   */
  static #fade(marker) {
    const unseen = Boolean(marker.userData.unseen);
    if (Boolean(marker.userData.faded) === unseen) return;
    marker.userData.faded = unseen;
    marker.traverse((child) => {
      if (!child.isMesh) return;
      for (const material of [child.material].flat()) {
        material.userData.seenOpacity ??= { transparent: material.transparent, opacity: material.opacity };
        material.transparent = unseen || material.userData.seenOpacity.transparent;
        material.opacity = unseen ? material.userData.seenOpacity.opacity * UNSEEN_OPACITY : material.userData.seenOpacity.opacity;
        material.needsUpdate = true;
      }
    });
  }

  /**
   * @param {string} model A robot model's name.
   * @returns {Promise<THREE.Object3D>} Its links as its URDF describes them at rest,
   *   loaded once.
   */
  #robotModel(model) {
    if (!this.#robotModels.has(model)) {
      const manager = new THREE.LoadingManager();
      this.#robotModels.set(model, loadDescription(this.#robotUrl(model), manager, new MeshLoading(manager, () => {})));
    }
    return this.#robotModels.get(model);
  }

  /**
   * @param {string} text A robot's name.
   * @param {boolean} edited Whether its plan is the one edited.
   * @returns {THREE.Sprite} The name, facing the camera and drawn over the environment
   *   so a robot inside furniture is still named.
   */
  #nameLabel(text, edited) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    context.font = RobotLabel.FONT;
    canvas.width = Math.ceil(context.measureText(text).width) + 2 * RobotLabel.PADDING;
    canvas.height = RobotLabel.FONT_SIZE + 2 * RobotLabel.PADDING;
    context.font = RobotLabel.FONT;
    context.fillStyle = edited ? RobotLabel.EDITED_BACKGROUND : RobotLabel.BACKGROUND;
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, canvas.height / 2);
    context.fill();
    context.fillStyle = RobotLabel.TEXT;
    context.textBaseline = 'middle';
    context.fillText(text, RobotLabel.PADDING, canvas.height / 2);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, sizeAttenuation: false }));
    sprite.renderOrder = 1;
    sprite.scale.set((LABEL_SCREEN_HEIGHT * canvas.width) / canvas.height, LABEL_SCREEN_HEIGHT, 1);
    sprite.position.z = MarkerSize.LABEL_LIFT;
    return sprite;
  }

  /**
   * @returns {THREE.Group} A pose target: a ring with an arrow along the heading.
   */
  #targetMarker() {
    const material = new THREE.MeshStandardMaterial({ color: MarkerColor.TARGET });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(MarkerSize.TARGET_RADIUS, MarkerSize.TARGET_TUBE, SEGMENTS / 2, SEGMENTS), material);
    ring.position.z = MarkerSize.TARGET_TUBE;
    const group = new THREE.Group();
    group.add(ring, this.#arrow(material));
    return group;
  }

  /**
   * @param {THREE.Material} material The arrow's material.
   * @returns {THREE.Mesh} An arrow head pointing along x.
   */
  #arrow(material) {
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(MarkerSize.ARROW_RADIUS, MarkerSize.ARROW_LENGTH, SEGMENTS), material);
    arrow.rotation.z = -Math.PI / 2;
    arrow.position.x = MarkerSize.ROBOT_RADIUS;
    return arrow;
  }

  /**
   * @param {string} model The object model's identifier.
   * @param {string|null} color The object's colour, or null for the default.
   * @param {boolean} ghost Whether the marker is a see-through put-down target.
   * @returns {THREE.Group} The object, a small box until its mesh is loaded.
   */
  #objectMarker(model, color, ghost) {
    const paint = new ObjectPaint(model, color, ghost);
    const group = new THREE.Group();
    const placeholder = new THREE.Mesh(new THREE.BoxGeometry(MarkerSize.PLACEHOLDER, MarkerSize.PLACEHOLDER, MarkerSize.PLACEHOLDER), paint.material);
    group.add(placeholder);
    group.userData.ghost = ghost;
    group.userData.footprint = Footprint.of(placeholder.clone());
    this.#mesh(model)
      .then((mesh) => {
        const copy = mesh.clone();
        paint.paint(copy);
        group.remove(placeholder);
        group.add(copy);
        group.userData.footprint = Footprint.of(mesh);
        if (this.#xray?.userData.marker === group) this.#showXray(group);
        // the loaded meshes take the fading the placeholder had
        group.userData.faded = false;
        PlanScene.#fade(group);
        this.#view.requestRender();
      })
      .catch((error) => this.#listeners.onError(error));
    return group;
  }

  /**
   * @param {string} model An object model's identifier.
   * @returns {Promise<{bottom: number, radius: number}>} The model's extent at rest:
   *   how far its origin lies above its lowest point, and the radius of the circle
   *   around its origin that holds it, seen from above; both 0 for a model without
   *   extent.
   */
  modelExtent(model) {
    return this.#mesh(model).then((mesh) => {
      const footprint = Footprint.of(mesh);
      return { bottom: footprint.bottom, radius: footprint.radius };
    });
  }

  /**
   * Let a dragged object rest on the surface under the pointer from now on: the shown
   * environment, the tops named by {@link setSupports} and the other objects.
   */
  restOnSurfaces() {
    this.#onSurfaces = true;
  }

  /**
   * @param {Array<{corners: Array<Array<number>>}>} supports The tops that hold objects
   *   besides the shown meshes, such as the robot's own table: each one's corners in
   *   world coordinates, in order around it.
   */
  setSupports(supports) {
    this.#supports = supports.map(({ corners }) => {
      const [a, b, c, d] = corners.map((corner) => new THREE.Vector3(...corner));
      const top = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints([a, b, c, a, c, d]), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      top.geometry.computeVertexNormals();
      top.updateMatrixWorld(true);
      return top;
    });
  }

  /**
   * @param {Array<number>} robotPose Where the robot stands.
   * @param {string} model The new object's model.
   * @param {Array<{position: Array<number>, radius: number}>} taken The plan's objects.
   * @param {function(Array<number>): (boolean|null)} reaches Whether an arm may reach
   *   a pose.
   * @returns {Promise<Array<number>|null>} A pose for a new object of the model resting
   *   on a free spot of a surface ahead of the robot, once the environment is shown
   *   (see `Surfaces.freeSpot`); null when there is none.
   */
  async freeSpot(robotPose, model, taken, reaches) {
    await this.#environmentShown;
    const footprint = Footprint.of(await this.#mesh(model));
    return this.#surfaces(null).freeSpot(robotPose, footprint, taken, reaches);
  }

  /**
   * @param {Selection} selection An object's marker.
   * @param {Array<number>} pose A pose for it, such as it turned where it stands.
   * @returns {Array<number>} The pose resting on what holds it there, so a turned long
   *   object does not sink into it; the pose itself without its marker.
   */
  rested(selection, pose) {
    const marker = this.#byKey.get(selection.key);
    const footprint = marker?.userData.footprint;
    if (!footprint) return pose;
    const [x, y, z] = PlanPose.position(pose);
    const height = this.#surfaces(marker).rest(x, y, PlanPose.yaw(pose), footprint, z - footprint.bottom + STEP_UP);
    return PlanPose.moved(pose, [x, y, PlanPose.rounded(height)]);
  }

  /**
   * @param {THREE.Object3D|null} left The marker left out, as the one dragged, or null.
   * @returns {Surfaces} What an object rests on: the shown environment, the tops the
   *   page named and the plan's objects, but put-down targets.
   */
  #surfaces(left) {
    const shown = this.#environment ? [...this.#environment.models.environmentModels(), this.#environment.objects.group] : [];
    const objects = [...this.#byKey.values()].filter((marker) => marker !== left && marker.userData[SELECTION_DATA].kind === MarkerKind.OBJECT && !marker.userData.ghost);
    this.#view.scene.updateMatrixWorld(true);
    return new Surfaces([...shown, ...this.#supports, ...objects]);
  }

  /**
   * @param {string} model An object model's identifier.
   * @returns {Promise<THREE.Object3D>} Its mesh, or a library model's links as its URDF
   *   describes them at rest, loaded once.
   */
  #mesh(model) {
    if (!this.#meshes.has(model)) this.#meshes.set(model, loadObjectModel(this.#objectUrl(model), model));
    return this.#meshes.get(model);
  }

  /**
   * @param {THREE.Object3D} marker A marker.
   * @param {Array<number>} pose Its pose.
   */
  #pose(marker, pose) {
    marker.position.set(...PlanPose.position(pose));
    marker.quaternion.set(...PlanPose.orientation(pose));
  }

  /**
   * @returns {Bounds|null} The box around the markers, or null without any.
   */
  #markerBounds() {
    const box = new THREE.Box3().setFromObject(this.#markers);
    return box.isEmpty() ? null : new Bounds(box.min.toArray(), box.max.toArray());
  }

  /**
   * Light an empty floor and look at it.
   */
  #showFloor() {
    this.#lighting.showStudio(this.#view.renderer, this.#view.scene, FLOOR_REGION);
    this.#view.frame(FLOOR_REGION);
  }

  /**
   * Draw the picked object once more over everything, see-through, so it shows where
   * furniture or the robot hides it.
   * @param {THREE.Object3D} marker The picked object's marker.
   */
  #showXray(marker) {
    this.#hideXray();
    const xray = new THREE.Group();
    xray.userData.marker = marker;
    const material = new THREE.MeshBasicMaterial({ color: MarkerColor.SELECTION, transparent: true, opacity: XRAY_OPACITY, depthTest: false, depthWrite: false });
    marker.updateMatrixWorld(true);
    marker.traverse((child) => {
      if (!child.isMesh) return;
      const copy = new THREE.Mesh(child.geometry, material);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(marker.matrixWorld.clone().invert().multiply(child.matrixWorld));
      copy.renderOrder = 2;
      xray.add(copy);
    });
    marker.add(xray);
    this.#xray = xray;
    this.#view.requestRender();
  }

  /**
   * Stop drawing the picked object over everything.
   */
  #hideXray() {
    if (!this.#xray) return;
    this.#xray.children[0]?.material.dispose();
    this.#xray.removeFromParent();
    this.#xray = null;
    this.#view.requestRender();
  }

  // %% handles

  /**
   * Let the handles turn the selection about the vertical; dragging the marker itself
   * moves it.
   */
  #applyMode() {
    this.#handles.setMode('rotate');
    this.#handles.showX = false;
    this.#handles.showY = false;
    this.#handles.showZ = true;
    this.#view.requestRender();
  }

  /**
   * Rest a dragged free-place marker where the page says, and tint it by whether an arm
   * may reach it.
   */
  #moved() {
    const marker = this.#handles.object;
    if (!marker?.userData.slides || !this.#selection) return;
    const pose = [...marker.position.toArray(), ...marker.quaternion.toArray()];
    const answer = this.#listeners.onMove(this.#selection, pose);
    if (!answer) return;
    this.#pose(marker, answer.pose);
    PlanScene.#tint(marker, answer.reachable);
    this.#view.requestRender();
  }

  /**
   * @param {THREE.Object3D} marker A free-place marker.
   * @param {boolean|null} reachable Whether an arm may reach it, or null while it is not
   *   known, which keeps the marker's own colour.
   */
  static #tint(marker, reachable) {
    marker.traverse((child) => {
      if (!child.isMesh) return;
      child.userData.ownColor ??= child.material.color.getHex();
      const color = reachable === null ? child.userData.ownColor : reachable ? MarkerColor.REACHABLE : MarkerColor.UNREACHABLE;
      child.material.color.setHex(color);
    });
  }

  /**
   * Draw the zones on the table, each a see-through rectangle with its outline.
   * @param {Array<{identifier: string, label: string, corners: Array<Array<number>>}>} zones
   *   The zones' corners in world coordinates.
   */
  #showZones(zones) {
    const signature = JSON.stringify(zones);
    if (signature === this.#zoneSignature) return;
    this.#zoneSignature = signature;
    this.#zones.clear();
    for (const zone of zones) {
      const corners = zone.corners.map((corner) => new THREE.Vector3(...corner));
      const area = new THREE.BufferGeometry().setFromPoints([corners[0], corners[1], corners[2], corners[0], corners[2], corners[3]]);
      const fill = new THREE.Mesh(area, new THREE.MeshBasicMaterial({ color: MarkerColor.ZONE, transparent: true, opacity: ZONE_OPACITY, side: THREE.DoubleSide, depthWrite: false }));
      const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), new THREE.LineBasicMaterial({ color: MarkerColor.ZONE }));
      fill.name = zone.identifier;
      this.#zones.add(fill, outline);
    }
    this.#view.requestRender();
  }

  /**
   * Draw what a detection looked in and what came back: the box as orange edges, where
   * the step expected the object (where the plan was validated, or where the object was
   * last seen once the step was planned again) as a white ball, and every reported
   * object as a box of its size in its first colour, edged green when the step took it,
   * red when it took it too far from there, grey otherwise.
   * @param {Object|null} report A `PerceptionReport`, or null to draw nothing.
   */
  #showPerception(report) {
    const signature = JSON.stringify(report);
    if (signature === this.#perceptionSignature) return;
    this.#perceptionSignature = signature;
    this.#perception.clear();
    if (report) {
      const [low, high] = report[PerceptionReportKey.BOX];
      this.#perception.add(PlanScene.#edgedBox(low, high, MarkerColor.SEARCH_BOX));
      const grounded = report[PerceptionReportKey.GROUNDED];
      if (grounded) {
        const ball = new THREE.Mesh(new THREE.SphereGeometry(GROUNDED_RADIUS), new THREE.MeshBasicMaterial({ color: MarkerColor.GROUNDED }));
        ball.position.set(...grounded);
        this.#perception.add(ball);
      }
      for (const seen of report[PerceptionReportKey.OBJECTS] ?? []) {
        const centre = seen[ReportedObjectKey.POSITION];
        const size = (seen[ReportedObjectKey.SIZE] ?? [0, 0, 0]).map((extent) => Math.max(extent, SMALLEST_REPORTED));
        const low = centre.map((value, axis) => value - size[axis] / 2);
        const high = centre.map((value, axis) => value + size[axis] / 2);
        const verdict = seen[ReportedObjectKey.VERDICT];
        const edge = verdict === ReportedObjectVerdict.ACCEPTED ? MarkerColor.TAKEN : verdict === ReportedObjectVerdict.TOO_FAR ? MarkerColor.TOO_FAR : MarkerColor.LEFT;
        const body = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color((seen[ReportedObjectKey.COLORS] ?? [])[0] ?? 'white'), transparent: true, opacity: REPORTED_OPACITY, depthWrite: false }));
        body.position.set(...centre);
        this.#perception.add(body, PlanScene.#edgedBox(low, high, edge));
      }
    }
    this.#view.requestRender();
  }

  /**
   * @param {Array<number>} low A box's lowest corner.
   * @param {Array<number>} high Its highest corner.
   * @param {number} color The colour of its edges.
   * @returns {THREE.LineSegments} The box's edges.
   */
  static #edgedBox(low, high, color) {
    const size = high.map((value, axis) => value - low[axis]);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...size)), new THREE.LineBasicMaterial({ color }));
    edges.position.set(...low.map((value, axis) => value + size[axis] / 2));
    return edges;
  }

  /**
   * Report the dragged marker's new pose.
   */
  #placed() {
    const marker = this.#handles.object;
    if (!marker || !this.#selection) return;
    const pose = [...marker.position.toArray(), ...marker.quaternion.toArray()].map(PlanPose.rounded);
    this.#listeners.onPlace(this.#selection, pose);
  }

  /**
   * @param {string} type An event type.
   * @param {function(Event): void} listener Its listener on the canvas.
   */
  #listenOnCanvas(type, listener) {
    this.#view.renderer.domElement.addEventListener(type, listener);
    this.#canvasListeners.push([type, listener]);
  }

  /**
   * @param {THREE.Object3D} marker A marker.
   * @returns {boolean} Whether it is being dragged, by its handles or pressed directly.
   */
  #isDragged(marker) {
    return (this.#handles.dragging || this.#drag !== null) && this.#handles.object === marker;
  }

  /**
   * Note a press; one on a marker, picked or not, picks it and starts dragging it, and
   * the camera stays still meanwhile.
   * @param {PointerEvent} event The pointer's press.
   */
  #pressed(event) {
    const onHandle = this.#handles.axis !== null;
    this.#press = { x: event.clientX, y: event.clientY, onHandle };
    if (event.button !== PRIMARY_BUTTON) return;
    const selection = onHandle ? null : this.#markerAt(event);
    if (pressTarget(onHandle, selection) !== PressTarget.MARKER) return;
    if (!selection.equals(this.#selection)) {
      this.select(selection);
      this.#listeners.onPick(selection);
    }
    // picking it may have shown the plan again, with a new marker for it
    const marker = this.#byKey.get(selection.key);
    if (!marker || this.#fixed.has(selection.key)) return;
    const height = marker.position.z;
    const pointer = { x: event.clientX, y: event.clientY };
    if (this.#onSurfaces && selection.kind === MarkerKind.OBJECT && !marker.userData.slides) {
      const grip = new ObjectGrip(marker.position.toArray(), pointerRay(this.#view, event).ray, this.#surfaces(marker));
      this.#drag = { drag: new MarkerDrag(selection, [marker.position.x, marker.position.y], [marker.position.x, marker.position.y], pointer), height, grip };
      this.#view.controls.enabled = false;
      return;
    }
    const grip = planePoint(this.#view, event, height);
    if (!grip) return;
    this.#drag = { drag: new MarkerDrag(selection, [marker.position.x, marker.position.y], grip, pointer), height, grip: null };
    this.#view.controls.enabled = false;
  }

  /**
   * Move the pressed marker with the pointer, resting a free-place marker where the page
   * says.
   * @param {PointerEvent} event The pointer's move.
   */
  #dragTo(event) {
    if (!this.#drag) return;
    if (this.#drag.grip) {
      this.#dragObject(event);
      return;
    }
    const point = planePoint(this.#view, event, this.#drag.height);
    const position = point && this.#drag.drag.follow(point, { x: event.clientX, y: event.clientY });
    const marker = this.#byKey.get(this.#drag.drag.selection.key);
    if (!position || !marker) return;
    marker.position.x = position[0];
    marker.position.y = position[1];
    this.#moved();
    this.#view.requestRender();
  }

  /**
   * Move the pressed object with the pointer, resting on the surface under it; the page
   * may still say where it rests.
   * @param {PointerEvent} event The pointer's move.
   */
  #dragObject(event) {
    const { drag, grip } = this.#drag;
    const marker = this.#byKey.get(drag.selection.key);
    if (!marker || !drag.leftClick({ x: event.clientX, y: event.clientY })) return;
    const yaw = new THREE.Euler().setFromQuaternion(marker.quaternion, 'ZYX').z;
    const position = grip.follow(pointerRay(this.#view, event).ray, marker.userData.footprint ?? new Footprint(), yaw);
    if (!position) return;
    marker.position.set(...position);
    const answer = this.#listeners.onMove(drag.selection, [...marker.position.toArray(), ...marker.quaternion.toArray()]);
    if (answer) this.#pose(marker, answer.pose);
    this.#view.requestRender();
  }

  /**
   * End dragging the pressed marker, reporting its new pose once it moved.
   */
  #endDrag() {
    const { drag } = this.#drag;
    this.#drag = null;
    this.#press = null;
    this.#view.controls.enabled = true;
    if (drag.moved) this.#placed();
  }

  /**
   * @param {PointerEvent} event A pointer event over the canvas.
   * @returns {Selection|null} The marker under the pointer a press grabs (see
   *   {@link preferredMarker}), or null.
   */
  #markerAt(event) {
    const hits = pointerRay(this.#view, event)
      .intersectObjects([...this.#byKey.values()], true)
      .map((hit) => {
        let current = hit.object;
        while (current && current.userData[SELECTION_DATA] === undefined) current = current.parent;
        return current ? current.userData[SELECTION_DATA] : null;
      })
      .filter(Boolean);
    return preferredMarker(hits, this.#selection);
  }

  /**
   * Select nothing for a click beside every marker; a press on a marker picked it
   * already.
   * @param {PointerEvent} event The pointer's release.
   */
  #pick(event) {
    const press = this.#press;
    this.#press = null;
    if (!press || press.onHandle || event.button !== PRIMARY_BUTTON) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_DISTANCE) return;
    const selection = this.#markerAt(event);
    this.select(selection);
    this.#listeners.onPick(selection);
  }
}
