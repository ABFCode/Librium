float h1(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * .1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
float ns(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * f * (f * (f * 6. - 15.) + 10.);
	return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x),
			   mix(h1(i + vec2(0, 1)), h1(i + 1.), f.x), f.y);
}
float fbm(vec2 p) {
	float a = 0., b = .5;
	for (int i = 0; i < 6; i++) {
		a += b * ns(p);
		p = mat2(1.62, 1.18, -1.18, 1.62) * p + 7.3;
		b *= .5;
	}
	return a;
}
