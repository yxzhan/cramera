/**
 * The Robot panel of the viewer's scene page: what the robot profile's robot can do,
 * its skills in the profile's words, and what it is made of, its arms and grippers and
 * its joints as the shown scene's model has them. Pressing a part or a joint lights it
 * up in the 3D view.
 */

import { PartKey, PartRole, PartSide, RobotKey, RobotProfileKey, SceneKey, SkillKey, ViewerEvent } from '../../protocol.js';

/**
 * The panel's identity and tab text.
 */
export const RobotPanelName = Object.freeze({ IDENTITY: 'robot', TITLE: 'Robot' });

/**
 * The joint types of a URDF model that do not move.
 */
const FIXED_JOINT = 'fixed';

/**
 * How a joint type is named for people.
 */
const JOINT_KINDS = Object.freeze({
  revolute: 'turns',
  continuous: 'turns freely',
  prismatic: 'slides',
  floating: 'moves freely',
  planar: 'slides in a plane',
});

/**
 * How a part's role is named for people.
 */
const ROLE_WORDS = Object.freeze({ [PartRole.ARM]: 'arm', [PartRole.END_EFFECTOR]: 'gripper' });

/**
 * How a part's side is named for people.
 */
const SIDE_WORDS = Object.freeze({ [PartSide.LEFT]: 'Left', [PartSide.RIGHT]: 'Right' });

/**
 * Degrees in a radian.
 */
const DEGREES = 180 / Math.PI;

// %% wording

/**
 * @param {Object} part A robot part of a scene description.
 * @returns {string} The part as people name it, such as *Left arm*.
 */
export function partLabel(part) {
  const role = ROLE_WORDS[part[PartKey.ROLE]] ?? part[PartKey.ROLE];
  const side = SIDE_WORDS[part[PartKey.SIDE]];
  return side ? `${side} ${role}` : role.charAt(0).toUpperCase() + role.slice(1);
}

/**
 * @param {{jointType: string, limit: {lower: number, upper: number}}} joint A joint of
 *   a URDF model.
 * @returns {string} How far it moves, in degrees or millimetres.
 */
export function jointRange(joint) {
  const { lower, upper } = joint.limit ?? {};
  if (joint.jointType === 'continuous' || lower === undefined || upper === undefined || lower === upper) return '';
  if (joint.jointType === 'prismatic') return `${Math.round(lower * 1000)} to ${Math.round(upper * 1000)} mm`;
  return `${Math.round(lower * DEGREES)}° to ${Math.round(upper * DEGREES)}°`;
}

// %% panel

export class RobotPanel {
  /**
   * The panel's element.
   * @type {HTMLElement}
   */
  element;

  /**
   * The viewer's document.
   * @type {Document}
   */
  #document;

  /**
   * The application's event bus.
   * @type {import('../../core/event-bus.js').EventBus}
   */
  #bus;

  /**
   * The robot profile, or null while it is not known or none is configured.
   * @type {Object|null}
   */
  #profile = null;

  /**
   * The shown scene, or null.
   * @type {Object|null}
   */
  #scene = null;

  /**
   * @param {Document} document The viewer's document.
   * @param {import('../../core/event-bus.js').EventBus} bus The application's event bus.
   */
  constructor(document, bus) {
    this.#document = document;
    this.#bus = bus;
    this.element = document.createElement('section');
    this.element.className = 'robot-panel';
    bus.subscribe(ViewerEvent.SCENE_LOADED, (scene) => this.showScene(scene));
    this.render();
  }

  /**
   * @param {Object|null} profile The robot profile, or null for none.
   */
  showProfile(profile) {
    this.#profile = profile;
    this.render();
  }

  /**
   * @param {Object} scene The loaded scene, with its `description` and `models`.
   */
  showScene(scene) {
    this.#scene = scene;
    this.render();
  }

  /**
   * Show the robot, its skills, its parts and its joints.
   */
  render() {
    const robot = this.#scene?.description?.[SceneKey.ROBOT] ?? null;
    const label = this.#profile?.[RobotProfileKey.LABEL] ?? robot?.[RobotKey.LABEL] ?? robot?.[RobotKey.NAME] ?? null;
    if (!label) {
      this.element.replaceChildren(this.#text('p', 'robot-empty', 'No robot is shown yet.'));
      return;
    }
    const children = [this.#text('h2', '', label)];
    const skills = this.#profile?.[RobotProfileKey.SKILLS] ?? [];
    if (skills.length) {
      children.push(this.#text('h3', '', 'What it can do'));
      const list = this.#document.createElement('ul');
      list.className = 'robot-skills';
      list.append(...skills.map((skill) => {
        const item = this.#document.createElement('li');
        item.append(this.#text('strong', '', skill[SkillKey.LABEL]));
        if (skill[SkillKey.DOCUMENTATION]) item.append(this.#text('span', '', skill[SkillKey.DOCUMENTATION]));
        return item;
      }));
      children.push(list);
    }
    const parts = robot?.[RobotKey.PART_ANNOTATIONS] ?? [];
    if (parts.length) {
      children.push(this.#text('h3', '', 'Arms and grippers'));
      const list = this.#document.createElement('div');
      list.className = 'robot-parts';
      // the viewer lights up the links the part alone names
      list.append(...parts.map((part) => this.#lighting(partLabel(part), [part[PartKey.NAME]])));
      children.push(list);
    }
    const joints = this.#joints();
    if (joints.length) {
      const details = this.#document.createElement('details');
      details.className = 'robot-joints';
      details.append(this.#text('summary', '', `Joints (${joints.length})`));
      const list = this.#document.createElement('ul');
      list.append(...joints.map((joint) => {
        const item = this.#document.createElement('li');
        const button = this.#lighting(joint.urdfName, joint.children.filter((child) => child.isURDFLink).map((child) => child.urdfName));
        const range = jointRange(joint);
        item.append(button, this.#text('span', 'joint-kind', `${JOINT_KINDS[joint.jointType] ?? joint.jointType}${range ? `, ${range}` : ''}`));
        return item;
      }));
      details.append(list);
      children.push(details);
    }
    children.push(this.#text('p', 'robot-hint', 'Press a part or a joint to light it up in the 3D view.'));
    this.element.replaceChildren(...children);
  }

  /**
   * @returns {Array<Object>} The movable joints of the shown robot models.
   */
  #joints() {
    const models = this.#scene?.models?.robotModels?.() ?? [];
    return models.flatMap((model) => Object.values(model.joints ?? {}).filter((joint) => joint.jointType !== FIXED_JOINT));
  }

  /**
   * @param {string} label The button's text.
   * @param {Array<string>} keys The links it lights up.
   * @returns {HTMLButtonElement} A button lighting up the links.
   */
  #lighting(label, keys) {
    const button = this.#text('button', 'robot-light', label);
    button.type = 'button';
    // lit up only: the view keeps its camera, which a double-click on the part moves
    button.addEventListener('click', () => this.#bus.publish(ViewerEvent.ENTITY_HIGHLIGHTED, keys));
    return button;
  }

  /**
   * @param {string} tag The element's tag.
   * @param {string} className Its class.
   * @param {string} text Its text.
   * @returns {HTMLElement} The element.
   */
  #text(tag, className, text) {
    const element = this.#document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }
}
