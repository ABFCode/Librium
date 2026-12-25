#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 o;
uniform vec2 res, shift;
uniform vec3 cam, tgt;
// p: how far into the book. T: how thick it is. unit: pixels from the middle to the edge
// of the field of view.
uniform float fov, unit, p, T, day, seed, lens, focus, frame;
uniform sampler2D wood, now, next;
uniform vec3 cloth, silk;
uniform int sheets;
// Always the same numbers. As uniforms they keep Direct3D from writing every loop out,
// which made preparing this shader take 25 seconds on Windows.
uniform int leafStrips, halvings, bounces;
uniform vec2 leafA[13], leafB[13];
uniform highp sampler2D curve;
const float W = 1.45, L = 2.15, CV = .04, RIBBON = .030;
//@noise

// Rays are followed through a real shape: the page curve, the boards, the turning leaf.
// Each pass adds one ray per pixel, and the picture sharpens as passes add up.
float rs;
float rnd() {
	rs = fract(rs + .61803398875);
	return rs;
}
vec2 rnd2() {
	return vec2(rnd(), fract(h1(gl_FragCoord.xy + vec2(17. * frame, rs * 91.)) + rs));
}
float sq(float x) {
	return x * x;
}
float side(float x) {
	return T * (x < 0. ? p : 1. - p) + .022;
}
// How high the pages stand at x. The same sum is in pages.ts.
float prof(float x) {
	float s = abs(x), t = side(x), k = 1. - exp(-pow(s / (.10 + .13 * T), 1.2));
	float low = .26 * T + .01;
	return low * (1. - k) +
		   (t + .13 * T * exp(-sq((s - .42) / .30)) * (.35 + t / T * .9) -
			.05 * T * pow(s / W, 3.) + .012 * smoothstep(1.05, 1.45, s)) *
			   k;
}
float pf(float x) {
	float f = clamp((x / W * .5 + .5) * 1023., 0., 1022.99);
	int i = int(f);
	vec2 c = vec2(texelFetch(curve, ivec2(i, 0), 0).r,
				  texelFetch(curve, ivec2(i + 1, 0), 0).r);
	return mix(c.x, c.y, fract(f));
}
vec2 box(vec3 ro, vec3 rd, vec3 lo, vec3 hi, out vec3 n) {
	vec3 a = (lo - ro) / rd, b = (hi - ro) / rd, m = min(a, b), M = max(a, b);
	float t0 = max(max(m.x, m.y), m.z), t1 = min(min(M.x, M.y), M.z);
	n = -sign(rd) * step(m.yzx, m.xyz) * step(m.zxy, m.xyz);
	return vec2(t0, t1);
}
// Pages: a curve drawn out along z.
float block(vec3 ro, vec3 rd, out vec3 n, int steps) {
	float top = T * 1.16 + .05;
	vec2 b = box(ro, rd, vec3(-W, 0, 0), vec3(W, top, L), n);
	if (b.x > b.y || b.y < 0.)
		return -1.;
	float t0 = max(b.x, 0.);
	vec3 q = ro + rd * t0;
	if (q.y < pf(q.x))
		return b.x > 0. ? t0 : -1.;
	float dt = (b.y - t0) / float(steps), lt = t0;
	for (int i = 1; i <= steps; i++) {
		float t = t0 + dt * float(i);
		q = ro + rd * t;
		if (q.y < pf(q.x)) {
			float a = lt, c = t;
			for (int k = 0; k < halvings; k++) {
				float m = (a + c) * .5;
				q = ro + rd * m;
				if (q.y < pf(q.x))
					c = m;
				else
					a = m;
			}
			float e = .004, x = ro.x + rd.x * c;
			n = normalize(vec3(prof(x - e) - prof(x + e), 2. * e, 0));
			return c;
		}
		lt = t;
	}
	return -1.;
}
// A leaf in the air: a bent line, drawn out along z.
vec2 at(int i, float z) {
	return mix(leafA[i], leafB[i], z / L);
}
float cr(vec2 a, vec2 b) {
	return a.x * b.y - a.y * b.x;
}
// Each strip of the leaf is a line that turns as it runs from one end to the other. Where
// a ray meets it is a quadratic.
float air(vec3 ro, vec3 rd, float tmax, out vec3 n, out float s) {
	float best = tmax;
	bool any = false;
	float v0 = ro.z / L, v1 = rd.z / L;
	for (int i = 0; i < leafStrips; i++) {
		vec2 A = leafA[i], E = leafA[i + 1] - A, dA = leafB[i] - A,
			 dE = leafB[i + 1] - leafB[i] - E;
		vec2 d0 = A + dA * v0 - ro.xy, d1 = dA * v1 - rd.xy, e0 = E + dE * v0,
			 e1 = dE * v1;
		float c = cr(d0, e0), b = cr(d0, e1) + cr(d1, e0), a = cr(d1, e1);
		vec2 T;
		float q = b * b - 4. * a * c;
		if (q < 0.)
			continue;
		q = -.5 * (b + (b < 0. ? -1. : 1.) * sqrt(q));
		T = vec2(abs(q) > 1e-9 ? c / q : -1., abs(a) > 1e-9 ? q / a : -1.);
		for (int k = 0; k < 2; k++) {
			float t = k == 0 ? T.x : T.y;
			if (t < .0005 || t > best)
				continue;
			float z = ro.z + rd.z * t;
			if (z < 0. || z > L)
				continue;
			vec2 e = e0 + e1 * t, d = d0 + d1 * t;
			float u = -dot(d, e) / dot(e, e);
			if (u < 0. || u > 1.)
				continue;
			best = t;
			any = true;
			vec2 m = normalize(e), a0 = i > 0 ? normalize(at(i, z) - at(i - 1, z)) : m,
				 b0 = i < 11 ? normalize(at(i + 2, z) - at(i + 1, z)) : m,
				 tg = normalize(mix(normalize(a0 + m), normalize(b0 + m), u)),
				 D = (dA + dE * u) / L;
			n = normalize(cross(vec3(D, 1), vec3(tg, 0)));
			s = (float(i) + u) / 12.;
		}
	}
	return any ? best : -1.;
}
bool blocked(vec3 ro, vec3 rd, float tm) {
	vec3 n;
	vec2 b = box(ro, rd, vec3(-W - .06, -CV, -.05), vec3(W + .06, 0, L + .05), n);
	if (b.x < b.y && b.x > .002 && b.x < tm)
		return true;
	float t = block(ro, rd, n, 22);
	return t > 0. && t < tm;
}
// The light: a shaded lamp at night, the sun through a window and leaves by day.
vec3 lightAt(vec3 q, vec3 n, float thin) {
	vec2 r = rnd2();
	vec3 l;
	float d, E;
	vec3 col;
	if (day > .5) {
		vec3 S = normalize(vec3(-.66, .60, -.34)), u = normalize(cross(S, vec3(0, 1, 0))),
			 v = cross(u, S);
		float a = 6.2831853 * r.x, m = sqrt(r.y) * .022;
		l = normalize(S + u * cos(a) * m + v * sin(a) * m);
		d = 30.;
		vec3 at = q + S * ((3.2 - q.y) / S.y);
		vec2 w = vec2(dot(at, u), dot(at, v));
		vec2 g = w * vec2(.62, .62) + vec2(.34, .18);
		vec2 f = abs(fract(g) - .5);
		float pane = (1. - smoothstep(.435, .490, max(f.x, f.y)));
		float lv = fbm(w * .60 + vec2(3.1, 1.7)) + .34 * (fbm(w * 2.7 + 9.) - .5);
		vec2 cl = (q.xz - vec2(.05, .75)) / vec2(1.9, 1.5);
		lv += -.31 * exp(-dot(cl, cl)) +
			  .13 * (1. - smoothstep(-3.6, -1.5, q.x + q.z * .35));
		float leaves = mix(.24, 1., 1. - smoothstep(.41, .57, lv));
		E = mix(.42, 1., pane) * leaves * 5.3;
		col = vec3(1., .83, .61);
	} else {
		vec3 P = vec3(-2.35, 2.85, -1.55) + vec3((r.x - .5) * .75, 0, (r.y - .5) * .75);
		l = P - q;
		d = length(l);
		l /= d;
		float spot = smoothstep(.36, .90, l.y);
		E = 37. * spot * l.y / (d * d);
		col = vec3(1., .70, .40);
	}
	float c = dot(n, l);
	float f = c > 0. ? c : -c * thin;
	if (f <= 0. || E < .001)
		return vec3(0);
	vec3 o2 = q + (c > 0. ? n : -n) * .004;
	if (blocked(o2, l, d))
		return vec3(0);
	vec3 m;
	float s;
	vec3 k = vec3(1);
	if (sheets > 0 && air(o2 + l * .01, l, d, m, s) > 0.)
		k = vec3(.20, .13, .075);
	if (c <= 0.)
		k *= vec3(1., .80, .56);
	return col * E * f * k;
}
vec3 fill() {
	return day > .5 ? vec3(.62, .72, .90) * .80 : vec3(.115, .082, .060);
}
vec3 lit() {
	return day > .5 ? vec3(2.1, 1.8, 1.4) : vec3(2.3, 1.55, .88);
}
float horizon(float x, float y, float d) {
	float m = 0.;
	for (int i = 0; i < 4; i++) {
		float s = .05 * pow(2.3, float(i));
		float X = x + d * s;
		if (abs(X) < W)
			m = max(m, (pf(X) - y) / s);
	}
	return m / sqrt(1. + m * m);
}
vec3 ink(sampler2D t, vec2 uv, float lod) {
	return textureLod(t, uv, lod).rrr;
}
vec3 paper(vec2 q, float s, bool nx, float lod) { // q: x (signed) and z on the spread
	vec2 uv = vec2(q.x / (2. * W) + .5, q.y / L);
	vec3 k = nx ? ink(next, uv, lod) : ink(now, uv, lod);
	vec3 back = nx ? ink(next, vec2(1. - uv.x, uv.y), lod + 1.2)
				   : ink(now, vec2(1. - uv.x, uv.y), lod + 1.2);
	float fib = fbm(q * 46.), spk = ns(q * 330.);
	vec3 c = vec3(.865, .812, .700) * (.965 + .07 * (fib - .48) + .03 * (spk - .5));
	float ed = min(min(W - s, q.y), L - q.y);
	c *= mix(vec3(.90, .845, .74), vec3(1), smoothstep(0., .32, ed + .06 * (fib - .5)));
	return c * mix(vec3(1), back, .045) *
		   mix(vec3(.030, .026, .025), vec3(1), smoothstep(.12, .95, k));
}
// What a ray sees. The light on it is worked out in one place, below: every function is
// copied into each place that calls it, and the light is the largest.
struct Surface {
	vec3 at, normal, colour, ambient;
	float through, gain;
};
// The end of the ribbon, lying on the table. x: across it, y: how far along.
vec2 ribbonAt(vec3 q) {
	float along = -q.z - .05;
	return vec2(q.x - (.040 + .30 * along * along + .035 * sin(along * 7.)), along);
}
vec3 shade(vec3 ro, vec3 rd, float coc0, bool first, out float tHit) {
	vec3 n, nb, m;
	float s;
	float t = block(ro, rd, n, first ? 46 : 24);
	vec2 b = box(ro, rd, vec3(-W - .06, -CV, -.05), vec3(W + .06, 0, L + .05), nb);
	float tb = (b.x < b.y && b.x > 0.) ? b.x : -1.;
	float tp = (-CV - ro.y) / rd.y;
	if (tp < 0.)
		tp = 1e9;
	float best = tp;
	int k = 0;
	if (tb > 0. && tb < best) {
		best = tb;
		k = 1;
	}
	if (t > 0. && t < best) {
		best = t;
		k = 2;
	}
	if (sheets > 0) {
		float ta = air(ro, rd, best, m, s);
		if (ta > 0.) {
			best = ta;
			k = 3;
		}
	}
	tHit = best;
	vec3 q = ro + rd * best;
	if (best > 60.)
		return day > .5 ? vec3(.55, .42, .29) : vec3(.002);
	float lod = first ? max(0., log2(1. + coc0 * abs(best - focus) / best * 620.)) : 2.5;
	Surface f = Surface(q, vec3(0, 1, 0), vec3(0), vec3(0), 0., 1.);

	bool isOpen = k == 2 && (n.y > .2 || abs(n.x) > .02 && abs(n.x) < .98);
	if (k == 3 || isOpen) { // paper
		bool fwd = dot(m, rd) < 0.;
		// The side of a leaf that faces right carries the old right-hand page.
		vec2 place = k == 3 ? vec2((fwd ? 1. : -1.) * s * W, q.z) : q.xz;
		f.colour = paper(place, abs(place.x), k == 3 ? !fwd : q.x > 0. && sheets > 0, lod);
		if (k == 3) {
			f.normal = fwd ? m : -m;
			f.through = .42;
			f.ambient = fill() * .85 + lit() * .10;
		} else {
			float w1 = ns(q.xz * vec2(2.6, 1.7) + 3.),
				  w2 = ns(q.xz * vec2(2.6, 1.7) + vec2(3.05, 3.));
			f.normal = normalize(
				n + vec3((w2 - w1) * .55, 0, (ns(q.xz * vec2(2., 2.6) + 8.) - .5) * .05));
			float hl = horizon(q.x, q.y, -1.), hr = horizon(q.x, q.y, 1.),
				  ao = clamp(1. - .62 * (hl + hr), .05, 1.);
			ao *= 1. - .55 * exp(-abs(q.x) / .045);
			f.ambient = fill() * ao * (.6 + .4 * f.normal.y) + lit() * (1. - ao) * .20;
			// The ribbon between the pages, and its shadow.
			float middle = .034 + .018 * sin(q.z * 2.3 + .6), dx = abs(q.x - middle);
			if (dx < RIBBON) {
				float u = (q.x - middle) / RIBBON;
				f.colour = silk *
						   (.72 + .16 * sin(q.z * 900.) +
							.55 * pow(.5 + .5 * sin(q.z * 3.1 + u * 1.6 + .4), 3.)) *
						   (1. - .45 * u * u);
				f.gain = 1.02 * (1. + .45 * (1. - smoothstep(-.97, -.82, u)) -
								 .35 * smoothstep(.80, 1., u));
			} else
				f.gain = 1. - (q.x > middle ? .62 : .30) *
								  exp(-(dx - RIBBON) / (q.x > middle ? .034 : .008));
		}
	} else if (k == 2) { // the edges of the pages
		bool front = abs(n.z) > .5;
		float sd = side(q.x), pr = prof(q.x), h = clamp(q.y / pr, 0., 1.);
		float along = front ? q.x : q.z;
		float cnt = max(4., sd / .0038);
		float lf = h * cnt;
		lf += 2.6 * (ns(vec2(along * 1.7, floor(h * cnt / 24.) * 7.3)) - .5) * 4. * h *
			  (1. - h);
		lf += .9 * (ns(vec2(along * 2.1, lf * .09)) - .5) +
			  .30 * (ns(vec2(along * 9., lf * .5)) - .5);
		float iD = floor(lf), fr = fract(lf);
		float tone =
			.80 + .26 * h1(vec2(iD, sign(q.x) * 3.)) - .10 * h1(vec2(floor(iD / 7.), 5.));
		float gap = smoothstep(.0, .30, fr) * (1. - smoothstep(.80, 1., fr));
		// Sewn in bundles of 24.
		float sig = abs(fract(lf / 24.) - .5) * 2.;
		tone *= 1. - .46 * smoothstep(.90, 1., sig);
		tone *= .93 + .14 * h1(vec2(floor(lf / 24.), 2.));
		float wear = fbm(vec2(along * 3., lf * .05));
		vec3 a = vec3(.80, .715, .565) * tone * mix(.50, 1., gap) * (.86 + .28 * wear);
		a = mix(a, a * vec3(.90, .80, .64), .35 * smoothstep(.55, .75, wear));
		if (front && abs(q.x) < .125 && q.y < .030) // the headband
			a = mix(silk * 1.1, vec3(.78, .70, .55), step(.5, fract(q.x * 44.))) *
				(1. - .6 * sq(q.x / .125));
		f.normal = normalize(n + vec3(0, (h1(vec2(iD, 9.)) - .35) * .55, 0));
		float ao = .35 + .65 * smoothstep(0., .16, q.y);
		f.ambient = fill() * ao * .62 + lit() * .10 * ao;
		if (front) {
			float dx = abs(q.x - .040);
			if (dx < RIBBON) {
				a = silk * (.8 + .2 * sin(q.y * 900.));
				f.gain = 1.1;
			} else
				f.gain = 1. - .5 * exp(-(dx - RIBBON) / (q.x > .04 ? .030 : .010));
		}
		f.colour = a;
	} else if (k == 1) { // the boards, in cloth
		vec2 u = nb.y > .5 ? q.xz : abs(nb.z) > .5 ? q.xy : q.zy;
		vec3 a = mix(vec3(dot(cloth, vec3(.3, .5, .2))), cloth, .80);
		float wv = sin(u.x * 560.) * sin(u.y * 560.),
			  sl = ns(u * vec2(210., 26.)) + ns(u * vec2(26., 210.));
		a *= .80 + .20 * wv + .34 * (sl - 1.);
		float e = nb.y > .5 ? 0. : smoothstep(-.016, 0., q.y);
		vec3 nn = normalize(nb + vec3(0, e * 1.1, 0) + vec3(wv * .07, 0, sl * .05 - .05));
		if (abs(nb.z) > .5) { // the spine
			float hx = (abs(q.x) - .155) / .020;
			a *= 1. - .62 * exp(-hx * hx);
			if (abs(q.x) < .15)
				nn = normalize(nn + vec3(q.x * 2.2, .25, 0));
		}
		float ao = nb.y > .5 ? .55 : .40 + .5 * smoothstep(-CV, 0., q.y);
		f.normal = nn;
		f.ambient = fill() * ao * .8 + lit() * .05;
		f.colour = a + pow(1. - abs(dot(rd, nn)), 4.) * .045;
	} else { // the table
		vec4 wd = textureLod(wood, vec2(q.x / 12. + .37, q.z / 8. + .31),
							 first ? max(0., lod * .45 - .6) : 3.);
		f.colour = wd.rgb;
		f.normal = normalize(vec3((wd.a - .5) * .045, 1, (wd.a - .5) * .07));
		vec2 d2 = max(abs(q.xz - vec2(0, L * .5)) - vec2(W + .06, L * .5 + .05), 0.);
		float ds = length(d2);
		float hgt = .10 + .9 * side(q.x);
		float ao = 1. - .86 * exp(-ds / .030) * .6 - .52 * exp(-ds / (.10 + hgt * .7));
		f.ambient = fill() * max(ao, .03) +
					lit() * .09 * exp(-ds / .35) * smoothstep(0., .05, ds);
		vec2 end = ribbonAt(q);
		if (first && end.y > 0. && end.y < .62) {
			float u = end.x / .024;
			if (abs(u) < 1. && end.y < .62 - .035 * (1. - abs(u))) {
				float wave = end.y * 11. + 1.;
				f.at = q + vec3(0, .012, 0);
				f.normal = normalize(vec3(u * .25, 1, .45 * cos(wave)));
				f.colour = silk * (.8 + .2 * sin(q.z * 900.)) * (1. - .3 * u * u);
				f.ambient = fill() * .8;
				f.gain = .72 + .5 * smoothstep(-.2, .9, sin(wave));
			} else
				f.gain = 1. - .55 * exp(-max(0., abs(end.x - .010) - .024) / .012);
		}
	}
	return f.colour * (lightAt(f.at, f.normal, f.through) + f.ambient) * f.gain;
}
void main() {
	rs = fract(h1(gl_FragCoord.xy) + seed);
	vec2 j = rnd2();
	vec2 uv = (gl_FragCoord.xy + j - .5 - res * .5) / unit - shift;
	vec3 f = normalize(tgt - cam), r = normalize(cross(vec3(0, 1, 0), f)),
		 u = cross(f, r);
	vec3 d = f + tan(fov * .5) * (uv.x * r + uv.y * u);
	vec2 a = rnd2();
	float an = 6.2831853 * a.x, m = sqrt(a.y) * lens;
	vec3 ro = cam + (r * cos(an) + u * sin(an)) * m, rd = normalize(cam + d * focus - ro);

	vec3 sum = vec3(0), weight = vec3(1);
	for (int bounce = 0; bounce < bounces; bounce++) {
		bool first = bounce == 0;
		float t;
		vec3 c = shade(ro, rd, first ? lens : 0., first, t);
		if (!first && t > 50.)
			c = fill() * .5;
		vec3 q = ro + rd * t;
		vec2 end = ribbonAt(q);
		bool onRibbon = end.y > 0. && end.y < .62 && abs(end.x) < .024;
		if (!first || abs(q.y + CV) > .0008 || t > 50. || onRibbon) {
			sum += weight * c;
			break;
		}
		// The table is varnished, so the book is reflected in it.
		vec4 wd = textureLod(wood, vec2(q.x / 12. + .37, q.z / 8. + .31), 1.);
		vec2 g = rnd2() - .5;
		vec3 nn = normalize(
			vec3((wd.a - .5) * .03 + g.x * .055, 1, (wd.a - .5) * .05 + g.y * .055));
		vec3 rr = reflect(rd, nn), nb;
		float gloss = (.030 + .55 * pow(1. - max(0., dot(-rd, nn)), 5.)) *
					  (.55 + .45 * wd.a);
		if (rr.y <= 0.) {
			sum = c;
			break;
		}
		sum = c * (1. - gloss);
		weight = vec3(gloss * (wd.a * .6 + .7));
		vec2 b = box(q, rr, vec3(-W - .06, -CV, -.05), vec3(W + .06, T * 1.2, L + .05), nb);
		if (b.x > b.y || b.y < 0.) {
			sum += weight *
				   (day > .5 ? vec3(.75, .80, .86) * (.5 + .9 * smoothstep(-.2, .9, -rr.x))
							 : vec3(.030, .021, .015));
			break;
		}
		ro = q + vec3(0, .002, 0);
		rd = rr;
	}
	o = vec4(min(sum, vec3(12)), 1);
}
