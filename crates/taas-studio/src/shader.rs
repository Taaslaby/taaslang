//! Шейдеры студии (OpenGL через eframe/glow):
//! - фон: полярная ночь с медленной морозной дымкой и зерном;
//! - «голос программы»: линия, которая дышит в покое, вздрагивает при запуске,
//!   показывает форму звука из `иһит` и дрожит угольком при ошибке.

use std::sync::{Arc, Mutex};

use eframe::egui;
use eframe::egui_glow;
use eframe::glow::{self, HasContext};

/// Сколько точек звука передаётся в шейдер голоса.
pub const WAVE_POINTS: usize = 128;

const VERTEX: &str = r#"
out vec2 v_uv;
void main() {
    // Один треугольник на весь прямоугольник, без буферов вершин
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    v_uv = p;
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
"#;

const NOISE: &str = r#"
float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
}
"#;

const BACKDROP: &str = r#"
in vec2 v_uv;
out vec4 o_color;
uniform vec2 u_res;
uniform float u_time;
void main() {
    vec2 uv = v_uv;
    float aspect = u_res.x / max(u_res.y, 1.0);
    vec3 top = vec3(0.043, 0.059, 0.102);
    vec3 bot = vec3(0.071, 0.094, 0.161);
    vec3 col = mix(bot, top, smoothstep(0.0, 1.0, uv.y));

    // Морозная дымка: два слоя шума дрейфуют в разные стороны
    vec2 q = vec2(uv.x * aspect, uv.y) * 2.2;
    float n = fbm(q + vec2(u_time * 0.010, -u_time * 0.006));
    float n2 = fbm(q * 1.7 - vec2(u_time * 0.007, 0.0));
    col += vec3(0.40, 0.52, 0.85) * smoothstep(0.45, 0.95, n * 0.6 + n2 * 0.4) * 0.05;

    // Холод сверху справа, тепло очага снизу слева
    vec2 a = uv * vec2(aspect, 1.0);
    col += vec3(0.62, 0.71, 1.00) * 0.055 * smoothstep(1.3, 0.0, distance(a, vec2(aspect * 0.95, 1.05)));
    col += vec3(0.96, 0.72, 0.38) * 0.035 * smoothstep(1.0, 0.0, distance(a, vec2(0.0, -0.1)));

    col *= 1.0 - 0.28 * pow(distance(uv, vec2(0.5)), 2.0);
    // Зерно убирает полосы на градиенте
    col += (hash(uv * u_res + fract(u_time) * 97.0) - 0.5) * 0.012;
    o_color = vec4(col, 1.0);
}
"#;

const VOICE: &str = r#"
in vec2 v_uv;
out vec4 o_color;
uniform vec2 u_res;
uniform float u_time;
uniform float u_wave[128];
uniform float u_sound;   // 0..1: звучит ли иһит
uniform float u_pulse;   // секунды с последнего пересчёта
uniform float u_error;   // 0..1: есть ли ошибка
uniform float u_live;    // 0..1: живой код идёт

float wave_at(float x) {
    float f = clamp(x, 0.0, 1.0) * 127.0;
    int i = int(floor(f));
    int j = min(i + 1, 127);
    return mix(u_wave[i], u_wave[j], fract(f));
}

float voice(float x) {
    float t = u_time;
    float taper = sin(3.14159 * x);
    float breath = 0.16 * sin(x * 9.4 + t * 1.3) * (0.6 + 0.4 * sin(t * 0.45))
                 + 0.04 * sin(x * 23.0 - t * 2.1);
    breath *= (1.0 - u_sound) * (1.0 - 0.5 * u_live) + 0.6 * u_live;
    float c = u_pulse * 1.5 - 0.1;
    float bump = exp(-u_pulse * 2.6) * 0.75 * exp(-pow((x - c) * 7.0, 2.0)) * sin((x - c) * 70.0);
    float sound = wave_at(x) * 0.85 * u_sound;
    float jitter = u_error * 0.22 * sin(x * 97.0 + t * 37.0) * (0.5 + 0.5 * noise(vec2(x * 40.0, t * 9.0)));
    return (breath + bump + sound + jitter) * taper;
}

void main() {
    float x = v_uv.x;
    float h = u_res.y;
    float py = (v_uv.y - 0.5) * h;
    float ly = voice(x) * h * 0.42;
    // Расстояние до ближайшей точки кривой в окрестности ±8 px —
    // линия одной толщины и на крутых перепадах звука
    float dx = 1.0 / max(u_res.x, 1.0);
    float d = abs(py - ly);
    for (int k = -8; k <= 8; k++) {
        float xk = x + float(k) * dx;
        vec2 diff = vec2(float(k), py - voice(xk) * h * 0.42);
        d = min(d, length(diff));
    }

    float energy = clamp(u_sound + exp(-u_pulse * 3.0) + 0.5 * u_live, 0.0, 1.0);
    vec3 cold = vec3(0.616, 0.706, 1.0);
    vec3 warm = vec3(0.957, 0.722, 0.376);
    vec3 ember = vec3(0.941, 0.478, 0.416);
    vec3 col = mix(mix(cold, warm, energy), ember, u_error);

    float ends = smoothstep(0.0, 0.05, x) * smoothstep(1.0, 0.95, x);
    float core = smoothstep(1.4, 0.0, d);
    // Свечение гаснет к краям полосы, чтобы не проступал прямоугольник
    float vfade = smoothstep(0.5 * h, 0.2 * h, abs(py));
    float glow = exp(-d * 0.12) * (0.30 + 0.30 * energy) * vfade;
    float base = smoothstep(0.8, 0.0, abs(py)) * 0.06;
    float a = clamp(core + glow + base, 0.0, 1.0) * ends;
    o_color = vec4(col * a, a);
}
"#;

pub struct VoiceParams {
    pub wave: Vec<f32>,
    pub sound: f32,
    pub pulse: f32,
    pub error: f32,
    pub live: f32,
}

struct Program {
    program: glow::Program,
}

impl Program {
    unsafe fn new(gl: &glow::Context, header: &str, fragment: &str) -> Result<Self, String> {
        let program = gl.create_program()?;
        let mut shaders = Vec::new();
        for (kind, body) in [
            (glow::VERTEX_SHADER, VERTEX.to_string()),
            (glow::FRAGMENT_SHADER, format!("{NOISE}{fragment}")),
        ] {
            let shader = gl.create_shader(kind)?;
            gl.shader_source(shader, &format!("{header}{body}"));
            gl.compile_shader(shader);
            if !gl.get_shader_compile_status(shader) {
                return Err(gl.get_shader_info_log(shader));
            }
            gl.attach_shader(program, shader);
            shaders.push(shader);
        }
        gl.link_program(program);
        if !gl.get_program_link_status(program) {
            return Err(gl.get_program_info_log(program));
        }
        for s in shaders {
            gl.detach_shader(program, s);
            gl.delete_shader(s);
        }
        Ok(Self { program })
    }

    unsafe fn f1(&self, gl: &glow::Context, name: &str, v: f32) {
        gl.uniform_1_f32(gl.get_uniform_location(self.program, name).as_ref(), v);
    }

    unsafe fn f2(&self, gl: &glow::Context, name: &str, v: [f32; 2]) {
        gl.uniform_2_f32(gl.get_uniform_location(self.program, name).as_ref(), v[0], v[1]);
    }
}

pub struct Shaders {
    backdrop: Program,
    voice: Program,
    vao: glow::VertexArray,
}

impl Shaders {
    pub fn new(gl: &glow::Context) -> Result<Self, String> {
        let version = egui_glow::ShaderVersion::get(gl);
        if !version.is_new_shader_interface() {
            return Err(format!("шейдеры өйөммөттөр: {version:?}"));
        }
        let header = format!(
            "{}#ifdef GL_ES\nprecision highp float;\n#endif\n",
            version.version_declaration()
        );
        unsafe {
            Ok(Self {
                backdrop: Program::new(gl, &header, BACKDROP)?,
                voice: Program::new(gl, &header, VOICE)?,
                vao: gl.create_vertex_array()?,
            })
        }
    }

    pub fn destroy(&self, gl: &glow::Context) {
        unsafe {
            gl.delete_program(self.backdrop.program);
            gl.delete_program(self.voice.program);
            gl.delete_vertex_array(self.vao);
        }
    }

    unsafe fn draw(&self, gl: &glow::Context, p: &Program) {
        gl.use_program(Some(p.program));
        gl.bind_vertex_array(Some(self.vao));
        gl.draw_arrays(glow::TRIANGLES, 0, 3);
    }

    fn paint_backdrop(&self, gl: &glow::Context, res: [f32; 2], time: f32) {
        unsafe {
            gl.use_program(Some(self.backdrop.program));
            self.backdrop.f2(gl, "u_res", res);
            self.backdrop.f1(gl, "u_time", time);
            self.draw(gl, &self.backdrop);
        }
    }

    fn paint_voice(&self, gl: &glow::Context, res: [f32; 2], time: f32, v: &VoiceParams) {
        let p = &self.voice;
        unsafe {
            gl.use_program(Some(p.program));
            p.f2(gl, "u_res", res);
            p.f1(gl, "u_time", time);
            p.f1(gl, "u_sound", v.sound);
            p.f1(gl, "u_pulse", v.pulse);
            p.f1(gl, "u_error", v.error);
            p.f1(gl, "u_live", v.live);
            let mut wave = [0.0f32; WAVE_POINTS];
            for (dst, src) in wave.iter_mut().zip(&v.wave) {
                *dst = src.clamp(-1.0, 1.0);
            }
            gl.uniform_1_f32_slice(gl.get_uniform_location(p.program, "u_wave").as_ref(), &wave);
            self.draw(gl, p);
        }
    }
}

fn callback(
    rect: egui::Rect,
    f: impl Fn(&Shaders, &glow::Context, [f32; 2]) + Send + Sync + 'static,
    shaders: Arc<Mutex<Shaders>>,
) -> egui::PaintCallback {
    egui::PaintCallback {
        rect,
        callback: Arc::new(egui_glow::CallbackFn::new(move |info, painter| {
            let vp = info.viewport_in_pixels();
            let res = [vp.width_px as f32, vp.height_px as f32];
            f(&shaders.lock().unwrap(), painter.gl(), res);
        })),
    }
}

pub fn backdrop(shaders: Arc<Mutex<Shaders>>, rect: egui::Rect, time: f32) -> egui::PaintCallback {
    callback(rect, move |s, gl, res| s.paint_backdrop(gl, res, time), shaders)
}

pub fn voice(
    shaders: Arc<Mutex<Shaders>>,
    rect: egui::Rect,
    time: f32,
    params: VoiceParams,
) -> egui::PaintCallback {
    callback(rect, move |s, gl, res| s.paint_voice(gl, res, time, &params), shaders)
}
