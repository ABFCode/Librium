#version 300 es
precision highp float;
// Turns the light that has been added up into colours for a screen.
uniform highp sampler2D acc;
uniform vec2 size;
uniform float day;
out vec4 o;
float h(vec2 p) {
	return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
void main() {
	vec2 uv = gl_FragCoord.xy / size;
	vec4 s = texture(acc, uv);
	vec3 c = s.rgb / max(s.a, 1.);
	c *= day > .5 ? .56 : .98;
	const mat3 A = mat3(.59719, .076, .0284, .35458, .90834, .13383, .04823, .01566,
						.83777),
			   B = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367,
						-.00605, 1.07602);
	c = A * c;
	c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081);
	c = pow(clamp(B * c, 0., 1.), vec3(1. / 2.2));
	c += (h(gl_FragCoord.xy) - .5) * .012;
	o = vec4(c, 1);
}
