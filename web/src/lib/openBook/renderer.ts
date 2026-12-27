import bookShader from "./book.frag?raw";
import noise from "./noise.glsl?raw";
import { pageHeight } from "./pages";
import printShader from "./print.frag?raw";
import woodShader from "./wood.frag?raw";

// Draws the open book with WebGL. One full-page triangle per pass, and every
// pass adds light to the ones before it.

export type Vec3 = [number, number, number];

export type View = {
	/** How far into the book it is open, from 0 to 1. */
	progress: number;
	thickness: number;
	isDay: boolean;
	cloth: Vec3;
	silk: Vec3;
	camera: Vec3;
	target: Vec3;
	/** Where the target sits, from the middle of the picture. */
	shift: [number, number];
	/** In radians, across `unit` pixels on both sides of the middle. */
	fieldOfView: number;
	/** That many pixels, for a picture of this size. */
	unit: (width: number, height: number) => number;
	focus: number;
	/** The outline of the leaf in the air, at its near and its far end. */
	leaf: [Float32Array, Float32Array] | null;
};

export type Renderer = NonNullable<Awaited<ReturnType<typeof createRenderer>>>;

const VERTEX = `#version 300 es
void main() {
	vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
	gl_Position = vec4(p * 2. - 1., 0, 1);
}`;
const WOOD_SIZE = 2048;
const CURVE_SIZE = 1024;
const LENS = 0.02;

const nextFrame = () =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, 16);
	});

/** null when this device can't draw it. */
export const createRenderer = async (
	canvas: HTMLCanvasElement,
	{ allowSoftware = false } = {},
) => {
	const gl = canvas.getContext("webgl2", {
		antialias: false,
		alpha: false,
		preserveDrawingBuffer: true,
		// Without a graphics chip a single picture takes many seconds.
		failIfMajorPerformanceCaveat: !allowSoftware,
	});
	if (!gl?.getExtension("EXT_color_buffer_float")) {
		return null;
	}
	const drop = () => gl.getExtension("WEBGL_lose_context")?.loseContext();

	const start = (fragment: string) => {
		const program = gl.createProgram();
		for (const [kind, source] of [
			[gl.VERTEX_SHADER, VERTEX],
			[gl.FRAGMENT_SHADER, fragment.replace("//@noise", noise)],
		] as const) {
			const shader = gl.createShader(kind);
			if (!shader) {
				return null;
			}
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		return program;
	};
	const programs = [bookShader, printShader, woodShader].map(start);
	// Compiling can take a second. Asking for the result too early would freeze
	// the page for that long.
	const parallel = gl.getExtension("KHR_parallel_shader_compile");
	for (const program of programs) {
		while (
			parallel &&
			program &&
			!gl.isContextLost() &&
			!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)
		) {
			await nextFrame();
		}
		if (!program || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
			if (program && !gl.isContextLost()) {
				console.warn(
					"The open book can't be drawn here",
					gl.getProgramInfoLog(program),
				);
			}
			drop();
			return null;
		}
	}
	const [book, print, wood] = programs.map((program) => {
		const places = new Map<string, WebGLUniformLocation | null>();
		return {
			use: () => gl.useProgram(program),
			at: (name: string) => {
				if (!places.has(name)) {
					places.set(
						name,
						program && gl.getUniformLocation(program as WebGLProgram, name),
					);
				}
				return places.get(name) ?? null;
			},
		};
	});

	gl.bindVertexArray(gl.createVertexArray());
	const bind = (unit: number, texture: WebGLTexture | null) => {
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, texture);
	};
	const newTexture = (unit: number, filter: number, wrap: number) => {
		const texture = gl.createTexture();
		bind(unit, texture);
		const isMipmapped = filter === gl.LINEAR_MIPMAP_LINEAR;
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
		gl.texParameteri(
			gl.TEXTURE_2D,
			gl.TEXTURE_MAG_FILTER,
			isMipmapped ? gl.LINEAR : filter,
		);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
		return texture;
	};
	const target = gl.createFramebuffer();
	const drawInto = (texture: WebGLTexture | null, w: number, h: number) => {
		gl.bindFramebuffer(gl.FRAMEBUFFER, target);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			texture,
			0,
		);
		gl.viewport(0, 0, w, h);
	};
	const fillPicture = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

	// Texture units: 0 the table, 1 and 2 the spreads, 3 the light so far, 4 the
	// curve of the pages.
	const table = newTexture(0, gl.LINEAR_MIPMAP_LINEAR, gl.MIRRORED_REPEAT);
	gl.texStorage2D(gl.TEXTURE_2D, 12, gl.RGBA8, WOOD_SIZE, WOOD_SIZE);
	const spreads = [1, 2].map((unit) =>
		newTexture(unit, gl.LINEAR_MIPMAP_LINEAR, gl.CLAMP_TO_EDGE),
	);
	const curve = newTexture(4, gl.NEAREST, gl.CLAMP_TO_EDGE);
	gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, CURVE_SIZE, 1);
	const sharper = gl.getExtension("EXT_texture_filter_anisotropic");

	let tableIsDay: boolean | null = null;
	const setTable = (isDay: boolean) => {
		if (tableIsDay === isDay) {
			return;
		}
		tableIsDay = isDay;
		drawInto(table, WOOD_SIZE, WOOD_SIZE);
		wood.use();
		gl.uniform2f(wood.at("res"), WOOD_SIZE, WOOD_SIZE);
		gl.uniform1f(wood.at("day"), isDay ? 1 : 0);
		fillPicture();
		bind(0, table);
		gl.generateMipmap(gl.TEXTURE_2D);
	};

	let curveKey = "";
	const setCurve = (progress: number, thickness: number) => {
		const key = `${progress},${thickness}`;
		if (curveKey === key) {
			return;
		}
		curveKey = key;
		const heights = Float32Array.from({ length: CURVE_SIZE }, (_, i) =>
			pageHeight((i / (CURVE_SIZE - 1) - 0.5) * 2.9, progress, thickness),
		);
		bind(4, curve);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.texSubImage2D(
			gl.TEXTURE_2D,
			0,
			0,
			0,
			CURVE_SIZE,
			1,
			gl.RED,
			gl.FLOAT,
			heights,
		);
	};

	let light: WebGLTexture | null = null;
	let size = [0, 0];
	let passes = 0;
	const setSize = (width: number, height: number) => {
		if (size[0] === width && size[1] === height) {
			return;
		}
		size = [width, height];
		gl.deleteTexture(light);
		light = newTexture(3, gl.LINEAR, gl.CLAMP_TO_EDGE);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
		passes = 0;
	};

	/** Adds one pass, or the given strip of one. */
	const addPass = (
		view: View,
		width: number,
		height: number,
		strip = [0, 1],
	) => {
		setSize(width, height);
		setTable(view.isDay);
		setCurve(view.progress, view.thickness);
		book.use();
		for (const [name, value] of [
			["wood", 0],
			["now", 1],
			["next", 2],
			["curve", 4],
			["leafStrips", 12],
			["halvings", 8],
			["bounces", 2],
		] as const) {
			gl.uniform1i(book.at(name), value);
		}
		gl.uniform2f(book.at("res"), width, height);
		gl.uniform2fv(book.at("shift"), view.shift);
		gl.uniform3fv(book.at("cam"), view.camera);
		gl.uniform3fv(book.at("tgt"), view.target);
		gl.uniform3fv(book.at("cloth"), view.cloth);
		gl.uniform3fv(book.at("silk"), view.silk);
		for (const [name, value] of [
			["fov", view.fieldOfView],
			["unit", view.unit(width, height)],
			["p", view.progress],
			["T", view.thickness],
			["day", view.isDay ? 1 : 0],
			["lens", LENS],
			["focus", view.focus],
		] as const) {
			gl.uniform1f(book.at(name), value);
		}
		gl.uniform1i(book.at("sheets"), view.leaf ? 1 : 0);
		if (view.leaf) {
			gl.uniform2fv(book.at("leafA[0]"), view.leaf[0]);
			gl.uniform2fv(book.at("leafB[0]"), view.leaf[1]);
		}

		const [index, count] = strip;
		drawInto(light, width, height);
		if (index === 0) {
			if (passes === 0) {
				gl.clearColor(0, 0, 0, 0);
				gl.clear(gl.COLOR_BUFFER_BIT);
			}
			passes++;
		}
		const edge = (i: number) => Math.floor((height * i) / count);
		gl.enable(gl.SCISSOR_TEST);
		gl.scissor(0, edge(index), width, edge(index + 1) - edge(index));
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE);
		gl.uniform1f(book.at("seed"), (passes * 0.754877666) % 1);
		gl.uniform1f(book.at("frame"), passes % 512);
		fillPicture();
		gl.disable(gl.BLEND);
		gl.disable(gl.SCISSOR_TEST);
	};

	return {
		addPass,
		/** Starts the next picture. */
		restart: () => {
			passes = 0;
		},
		/** Puts what has been drawn so far on the canvas. */
		show: (isDay: boolean) => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, canvas.width, canvas.height);
			print.use();
			bind(3, light);
			gl.uniform1i(print.at("acc"), 3);
			gl.uniform2f(print.at("size"), canvas.width, canvas.height);
			gl.uniform1f(print.at("day"), isDay ? 1 : 0);
			fillPicture();
		},
		/** Slot 0 is the spread lying open. Slot 1 is under a leaf in the air. */
		setSpread: (slot: 0 | 1, page: HTMLCanvasElement) => {
			bind(slot + 1, spreads[slot]);
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, page);
			if (sharper) {
				gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, 8);
			}
			gl.generateMipmap(gl.TEXTURE_2D);
		},
		swapSpreads: () => {
			spreads.reverse();
			bind(1, spreads[0]);
			bind(2, spreads[1]);
		},
		/** Milliseconds one pass takes per pixel here. */
		measure: async (view: View) => {
			const pixel = new Float32Array(4);
			const time = (width: number, height: number, count: number) => {
				const started = performance.now();
				passes = 0;
				for (let i = 0; i < count; i++) {
					addPass(view, width, height);
				}
				// Reading a pixel back waits for the graphics chip, and so does the
				// page. The pictures have to be small enough for that.
				gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
				return performance.now() - started;
			};
			// The first pass gets the table and the textures ready, which can take
			// long. Nothing has to be timed yet, so the page goes on meanwhile.
			addPass(view, 60, 28);
			const ready = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
			gl.flush();
			while (
				ready &&
				!gl.isContextLost() &&
				gl.getSyncParameter(ready, gl.SYNC_STATUS) !== gl.SIGNALED
			) {
				await nextFrame();
			}
			gl.deleteSync(ready);
			let perPixel = 0;
			// A quick chip needs a larger picture before there is anything to time.
			// One without hope is found with the smallest, before it holds up the
			// page. Every pass also takes a little whatever its size, so there it has
			// to be far too slow.
			for (const scale of [0.5, 1, 2, 4]) {
				const width = 240 * scale;
				const height = 112 * scale;
				const times: number[] = [];
				for (const count of [1, 4, 1]) {
					await nextFrame();
					times.push(time(width, height, count));
				}
				// The difference leaves out the waiting itself.
				const taken = times[1] - times[2];
				perPixel = Math.max(0, taken) / 3 / (width * height);
				if (taken > (scale < 1 ? 30 : 6)) {
					break;
				}
			}
			passes = 0;
			return perPixel;
		},
		isLost: () => gl.isContextLost(),
		dispose: drop,
	};
};
