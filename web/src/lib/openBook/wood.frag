#version 300 es
precision highp float;
// The table: walnut under the lamp, oak in the sun. Drawn once.
out vec4 o;
uniform vec2 res;
uniform float day;
//@noise

void main() {
	vec2 p = gl_FragCoord.xy / res * vec2(12., 8.);
	float row = floor(p.y / 1.35), y = fract(p.y / 1.35), seed = h1(vec2(row, 4.));
	float x = p.x + seed * 31.;
	float bend = fbm(vec2(x * .32, p.y * .8 + seed * 9.));
	float rings = p.y * 3.2 + bend * 5.5 + seed * 8.;
	float g = fbm(vec2(x * .35, rings * 1.6));
	float r = .5 + .5 * sin(rings * 7. + g * 5.);
	float pores = smoothstep(.62, .9, ns(vec2(x * 5., p.y * 150.))) *
				  smoothstep(.35, .7, ns(vec2(x * 1.3, p.y * 24.)));
	float fine = fbm(vec2(x * 2.4, p.y * 70.));
	float m = .50 + .42 * (g - .45) + .20 * (r - .5) + .30 * (fine - .48) - .26 * pores +
			  (seed - .5) * .16;
	vec3 walnut = mix(vec3(.050, .026, .014), vec3(.250, .128, .062), clamp(m, 0., 1.)),
		 oak = mix(vec3(.24, .150, .082), vec3(.56, .405, .255),
				   clamp(m * 1.1 + .05, 0., 1.));
	vec3 c = mix(walnut, oak, day);
	float gap = min(y, 1. - y) * 1.35;
	c *= 1. - .8 * exp(-pow(gap / .010, 2.));
	o = vec4(c, clamp(.5 + (fine - .48) - .5 * pores, 0., 1.));
}
