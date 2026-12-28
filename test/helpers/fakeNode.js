"use strict";

/** tests see everything at once, see test/smooth.test.js for real frames */
globalThis.requestAnimationFrame ??= (draw) => draw();

/** just enough of an element for the new interface */
class FakeNode extends EventTarget
{
	children = [];
	attributes = {};
	style = { setProperty: (name, value) => { this.properties[name] = value; } };
	classes = new Set();
	/** find elements inside by the class they were created with */
	all(name) { return this.children.flatMap((child) => child instanceof FakeNode ? [...child.className === name ? [child] : [], ...child.all(name)] : []); }
	className = "";
	classList = { toggle: (name, on) => { this.classes[on ? "add" : "delete"](name); } };
	clientWidth = 358;
	clientHeight = 440;
	parts = {};
	append(...nodes) { this.children.push(...nodes); }
	prepend(...nodes) { this.children.unshift(...nodes); }
	replaceChildren(...nodes) { this.children = nodes; }
	setAttribute(name, value) { this.attributes[name] = String(value); }
	querySelector(selector) { return this.parts[selector] ??= new FakeNode(); }
	setPointerCapture() {}
	focus() {}
	before() {}
	after() {}
	click() { this.onclick?.(); this.dispatchEvent(new Event("click")); }
	dataset = {};
	properties = {};
	finger(type, clientX, clientY) { this.dispatchEvent(Object.assign(new Event("pointer" + type), { clientX, clientY, pointerId: 1, button: 0 })); }
	press(key) { this.dispatchEvent(Object.assign(new Event("keydown"), { key })); }
}

module.exports = { FakeNode };
