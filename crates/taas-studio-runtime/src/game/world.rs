//! Physics and collectibles only. No VM, input, renderer or wall clock here.
const MARGIN: f64 = 12.0;
const CLASSIC_WIDTH: f64 = 420.0;
const CLASSIC_HEIGHT: f64 = 300.0;
const WORLD_LIMIT: f64 = 16_384.0;
const MIN_VIEW: f64 = 96.0;
const MAX_VIEW: f64 = 1024.0;

#[derive(Debug, PartialEq)]
pub(crate) struct Camera {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
}

const PICKUP_RADIUS: f64 = 19.0;
// The CLI still sends a decimal bit mask, in order of creation.
const MAX_COINS: usize = u64::BITS as usize;
const MAX_PLATFORMS: usize = 32;
const MIN_PLATFORM_WIDTH: f64 = 8.0;
const MIN_PLATFORM_HEIGHT: f64 = 4.0;
const EPS: f64 = 1e-9;
const STEP_US: u32 = 10_000;
const STEP: f64 = STEP_US as f64 / 1_000_000.0;

pub(crate) struct Coin {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) collected: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Platform {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
}

// Bodies own integration state; the single terrain owns all static
// collision geometry. Rendering dimensions and costume changes are unrelated.
pub(crate) struct Terrain {
    pub(crate) width: f64,
    pub(crate) height: f64,
    pub(crate) platforms: Vec<Platform>,
}

pub(crate) struct Body {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(super) half: f64,
    pub(crate) gravity: f64,
    pub(crate) vy: f64,
    remainder_us: u32,
}

pub(crate) struct World {
    pub(crate) terrain: Terrain,
    pub(crate) hero: Body,
    view_width: f64,
    view_height: f64,
    pub(crate) coins: Vec<Coin>,
}

impl World {
    #[cfg(test)]
    fn classic() -> Self {
        let mut world = Self::empty(50.0, 150.0).unwrap();
        world.seed_classic();
        world
    }

    pub(super) fn seed_classic(&mut self) {
        debug_assert!(self.coins.is_empty());
        for (x, y) in [
            (115.0, 150.0),
            (185.0, 60.0),
            (260.0, 150.0),
            (345.0, 220.0),
            (390.0, 95.0),
        ] {
            self.add_coin(x, y).unwrap();
        }
    }

    pub(super) fn check_position(&self, x: f64, y: f64) -> Result<(), String> {
        let (right, floor) = (self.terrain.width - MARGIN, self.terrain.height - MARGIN);
        if !(MARGIN..=right).contains(&x) || !(MARGIN..=floor).contains(&y) {
            return Err(format!(
                "Точка вне сцены: x от 12 до {right}, y от 12 до {floor}"
            ));
        }
        Ok(())
    }

    pub(super) fn empty(x: f64, y: f64) -> Result<Self, String> {
        Self::level(CLASSIC_WIDTH, CLASSIC_HEIGHT, x, y)
    }

    pub(super) fn level(width: f64, height: f64, x: f64, y: f64) -> Result<Self, String> {
        if !(CLASSIC_WIDTH..=WORLD_LIMIT).contains(&width)
            || !(CLASSIC_HEIGHT..=WORLD_LIMIT).contains(&height)
            || width.fract() != 0.0
            || height.fract() != 0.0
        {
            return Err("эйгэ: целая ширина 420…16384, высота 300…16384".into());
        }
        let world = Self {
            terrain: Terrain {
                width,
                height,
                platforms: Vec::new(),
            },
            hero: Body::new(x, y, MARGIN),
            view_width: CLASSIC_WIDTH,
            view_height: CLASSIC_HEIGHT,
            coins: Vec::new(),
        };
        world.check_position(x, y)?;
        Ok(world)
    }

    // Initial placement is not a movement segment. Preserve coins and
    // gravity without collecting items along an invisible path.
    pub(super) fn place(&mut self, x: f64, y: f64) -> Result<(), String> {
        self.check_position(x, y)?;
        self.hero.x = x;
        self.hero.y = y;
        self.hero.vy = 0.0;
        Ok(())
    }

    pub(super) fn set_view(&mut self, width: f64, height: f64) -> Result<(), String> {
        if !(MIN_VIEW..=MAX_VIEW.min(self.terrain.width)).contains(&width)
            || !(MIN_VIEW..=MAX_VIEW.min(self.terrain.height)).contains(&height)
            || width.fract() != 0.0
            || height.fract() != 0.0
        {
            return Err("камера: целые размеры 96…1024, не больше мира".into());
        }
        self.view_width = width;
        self.view_height = height;
        Ok(())
    }

    // Camera origin is derived, never integrated. It cannot change physics,
    // go stale after a teleport or scroll past a world edge.
    pub(crate) fn camera(&self) -> Camera {
        Camera {
            x: (self.hero.x - self.view_width * 0.5)
                .clamp(0.0, self.terrain.width - self.view_width),
            y: (self.hero.y - self.view_height * 0.5)
                .clamp(0.0, self.terrain.height - self.view_height),
            width: self.view_width,
            height: self.view_height,
        }
    }

    pub(super) fn add_coin(&mut self, x: f64, y: f64) -> Result<(), String> {
        self.check_position(x, y)?;
        if self.coins.len() >= MAX_COINS {
            return Err(format!("На сцене может быть не более {MAX_COINS} монет"));
        }
        self.coins.push(Coin {
            x,
            y,
            collected: false,
        });
        Ok(())
    }

    pub(super) fn add_platform(
        &mut self,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> Result<(), String> {
        if !(width >= MIN_PLATFORM_WIDTH && height >= MIN_PLATFORM_HEIGHT)
            || x < 0.0
            || y < 0.0
            || x + width > self.terrain.width
            || y + height > self.terrain.height
        {
            return Err(format!(
                "платформа: прямоугольник внутри мира (ширина от {MIN_PLATFORM_WIDTH}, высота от {MIN_PLATFORM_HEIGHT})"
            ));
        }
        if self.terrain.platforms.len() >= MAX_PLATFORMS {
            return Err(format!(
                "На сцене может быть не более {MAX_PLATFORMS} платформ"
            ));
        }
        self.terrain.platforms.push(Platform {
            x,
            y,
            width,
            height,
        });
        Ok(())
    }

    pub(crate) fn score(&self) -> usize {
        self.coins.iter().filter(|coin| coin.collected).count()
    }

    #[cfg(any(test, not(target_arch = "wasm32")))]
    pub(super) fn mask(&self) -> u64 {
        self.coins
            .iter()
            .enumerate()
            .fold(0, |mask, (i, coin)| mask | (u64::from(coin.collected) << i))
    }

    pub(super) fn nearest_coin_delta(&self) -> (f64, f64) {
        self.coins
            .iter()
            .filter(|coin| !coin.collected)
            .map(|coin| (coin.x - self.hero.x, coin.y - self.hero.y))
            .min_by(|(ax, ay), (bx, by)| (ax * ax + ay * ay).total_cmp(&(bx * bx + by * by)))
            .unwrap_or((0.0, 0.0))
    }

    // The historical hero is always solid and alone collects coins.
    // Other bodies receive the same terrain and an empty pickup slice.
    pub(super) fn move_by(&mut self, dx: f64, dy: f64) {
        self.hero.move_by(&self.terrain, dx, dy, &mut self.coins);
    }
    pub(crate) fn grounded(&self) -> bool {
        self.hero.grounded(&self.terrain)
    }
    pub(super) fn set_gravity(&mut self, g: f64) -> Result<(), String> {
        self.hero.set_gravity(g)
    }
    pub(super) fn jump(&mut self, speed: f64) -> Result<(), String> {
        self.hero.jump(&self.terrain, speed)
    }
    pub(super) fn advance(&mut self, dt: f64) {
        self.hero.advance(&self.terrain, dt, &mut self.coins);
    }
}

impl Body {
    pub(super) fn new(x: f64, y: f64, half: f64) -> Self {
        Self {
            x,
            y,
            half,
            gravity: 0.0,
            vy: 0.0,
            remainder_us: 0,
        }
    }

    pub(super) fn check_fit(&self, terrain: &Terrain) -> Result<(), String> {
        let r = self.half;
        if !(r..=terrain.width - r).contains(&self.x) || !(r..=terrain.height - r).contains(&self.y)
        {
            return Err("Для физики сдвиньте спрайт от края сцены на половину его рамки.".into());
        }
        if terrain.platforms.iter().any(|p| {
            self.x + r > p.x + EPS
                && self.x - r < p.x + p.width - EPS
                && self.y + r > p.y + EPS
                && self.y - r < p.y + p.height - EPS
        }) {
            return Err("Спрайт внутри платформы. Сдвиньте его перед включением физики.".into());
        }
        Ok(())
    }

    pub(super) fn move_sprite(&mut self, terrain: &Terrain, dx: f64, dy: f64) {
        if self.gravity == 0.0 {
            // Preserve the old nonphysical sprite's range and pass-through.
            self.x = (self.x + dx).clamp(MARGIN, terrain.width - MARGIN);
            self.y = (self.y + dy).clamp(MARGIN, terrain.height - MARGIN);
        } else {
            self.move_by(terrain, dx, dy, &mut []);
        }
    }

    fn move_by(&mut self, terrain: &Terrain, dx: f64, dy: f64, coins: &mut [Coin]) {
        let (x0, y0) = (self.x, self.y);
        let mut nx = (x0 + dx).clamp(self.half, terrain.width - self.half);
        for p in &terrain.platforms {
            if y0 + self.half > p.y + EPS && y0 - self.half < p.y + p.height - EPS {
                if nx > x0 && x0 + self.half <= p.x + EPS && nx + self.half > p.x {
                    nx = nx.min(p.x - self.half);
                } else if nx < x0
                    && x0 - self.half >= p.x + p.width - EPS
                    && nx - self.half < p.x + p.width
                {
                    nx = nx.max(p.x + p.width + self.half);
                }
            }
        }
        nx = nx.clamp(self.half, terrain.width - self.half);

        let mut ny = (y0 + dy).clamp(self.half, terrain.height - self.half);
        let mut hit_floor = ny == terrain.height - self.half;
        let mut hit_ceiling = ny == self.half;
        for p in &terrain.platforms {
            if nx + self.half > p.x + EPS && nx - self.half < p.x + p.width - EPS {
                if ny > y0 && y0 + self.half <= p.y + EPS && ny + self.half >= p.y {
                    let top = p.y - self.half;
                    if top <= ny {
                        ny = top;
                        hit_floor = true;
                    }
                } else if ny < y0
                    && y0 - self.half >= p.y + p.height - EPS
                    && ny - self.half <= p.y + p.height
                {
                    let bottom = p.y + p.height + self.half;
                    if bottom >= ny {
                        ny = bottom;
                        hit_ceiling = true;
                    }
                }
            }
        }
        ny = ny.clamp(self.half, terrain.height - self.half);

        self.x = nx;
        self.y = ny;
        if (hit_floor && self.vy > 0.0) || (hit_ceiling && self.vy < 0.0) {
            self.vy = 0.0;
        }

        if coins.is_empty() {
            return;
        }
        // Test the whole travelled segment, including a zero-length step.
        let (sx, sy) = (self.x - x0, self.y - y0);
        let length2 = sx * sx + sy * sy;
        for coin in coins.iter_mut().filter(|coin| !coin.collected) {
            let (cx, cy) = (coin.x - x0, coin.y - y0);
            let t = if length2 == 0.0 {
                0.0
            } else {
                ((cx * sx + cy * sy) / length2).clamp(0.0, 1.0)
            };
            let (ex, ey) = (cx - sx * t, cy - sy * t);
            coin.collected = ex * ex + ey * ey <= PICKUP_RADIUS * PICKUP_RADIUS;
        }
    }

    pub(crate) fn grounded(&self, terrain: &Terrain) -> bool {
        if self.vy < 0.0 {
            return false;
        }
        if (self.y - (terrain.height - self.half)).abs() < 1e-6 {
            return true;
        }
        terrain.platforms.iter().any(|p| {
            (self.y - (p.y - self.half)).abs() < 1e-6
                && self.x + self.half > p.x + EPS
                && self.x - self.half < p.x + p.width - EPS
        })
    }

    pub(super) fn set_gravity(&mut self, acceleration: f64) -> Result<(), String> {
        if !(0.0..=10_000.0).contains(&acceleration) {
            return Err("тардыһыы: ускорение от 0 до 10000 пикселей/с²".into());
        }
        self.gravity = acceleration;
        if acceleration == 0.0 {
            self.vy = 0.0;
            self.remainder_us = 0;
        }
        Ok(())
    }

    pub(super) fn jump(&mut self, terrain: &Terrain, speed: f64) -> Result<(), String> {
        if !(speed > 0.0 && speed <= 10_000.0) {
            return Err("ыстан: скорость должна быть больше 0 и не больше 10000 пикселей/с".into());
        }
        if self.gravity > 0.0 && self.grounded(terrain) {
            self.vy = -speed;
        }
        Ok(())
    }

    // The host supplies 0 < dt <= 0.25 seconds. Keep fractional time, so
    // splitting a frame does not change the path under constant gravity.
    pub(super) fn advance(&mut self, terrain: &Terrain, dt: f64, coins: &mut [Coin]) {
        if self.gravity == 0.0 {
            return;
        }
        self.remainder_us += (dt * 1_000_000.0).round() as u32;
        let ticks = self.remainder_us / STEP_US;
        self.remainder_us %= STEP_US;
        for _ in 0..ticks {
            if self.grounded(terrain) {
                break;
            }
            let dy = (self.vy + 0.5 * self.gravity * STEP) * STEP;
            self.vy += self.gravity * STEP;
            self.move_by(terrain, 0.0, dy, coins);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const TOP: f64 = MARGIN;
    const RIGHT: f64 = CLASSIC_WIDTH - MARGIN;
    const FLOOR: f64 = CLASSIC_HEIGHT - MARGIN;

    #[test]
    fn camera_tracks_both_axes_but_never_changes_world_space() {
        let mut world = World::level(1280.0, 480.0, 12.0, 12.0).unwrap();
        assert_eq!(
            world.camera(),
            Camera {
                x: 0.0,
                y: 0.0,
                width: 420.0,
                height: 300.0
            }
        );
        world.add_coin(510.0, 240.0).unwrap();
        world.move_by(498.0, 228.0);
        assert_eq!((world.camera().x, world.camera().y), (300.0, 90.0));
        world.set_view(280.0, 200.0).unwrap();
        assert_eq!(
            (world.hero.x, world.hero.y, world.score()),
            (510.0, 240.0, 1)
        );
        assert_eq!((world.camera().x, world.camera().y), (370.0, 140.0));
        world.set_gravity(900.0).unwrap();
        for _ in 0..4 {
            world.advance(0.25);
        }
        assert!(world.grounded());
        assert_eq!(world.hero.y, 468.0);
        world.move_by(5000.0, 0.0);
        assert_eq!(
            (world.hero.x, world.camera().x, world.camera().y),
            (1268.0, 1000.0, 280.0)
        );
        world.jump(640.0).unwrap();
        world.advance(0.25);
        assert!(world.hero.y < 380.0 && world.camera().y < 280.0);
    }

    #[test]
    fn invalid_level_or_view_is_rejected_without_changing_camera() {
        let mut world = World::classic();
        let initial = world.camera();
        for n in [0.0, 421.5, 20000.0, f64::NAN] {
            assert!(World::level(n, 300.0, 50.0, 150.0).is_err());
            assert!(world.set_view(280.0, n).is_err());
            assert_eq!(world.camera(), initial);
        }
        assert!(World::level(1280.0, 480.0, 1269.0, 12.0).is_err());
        assert!(world.set_view(421.0, 300.0).is_err());
    }

    #[test]
    fn old_world_is_weightless_and_counts_each_crossed_coin_once() {
        let mut w = World::classic();
        w.advance(0.25);
        assert_eq!(
            (w.hero.x, w.hero.y, w.hero.vy, w.score()),
            (50.0, 150.0, 0.0, 0)
        );
        w.move_by(100.0, 0.0);
        assert_eq!(w.score(), 1);
        w.move_by(-100.0, 0.0);
        assert_eq!(w.score(), 1);
        w.move_by(1000.0, 0.0);
        assert_eq!((w.hero.x, w.score(), w.mask()), (RIGHT, 2, 5));
    }

    #[test]
    fn tangent_counts_but_near_miss_does_not() {
        let mut w = World::empty(50.0, 150.0).unwrap();
        w.add_coin(115.0, 169.0).unwrap();
        w.add_coin(115.0, 169.1).unwrap();
        w.move_by(100.0, 0.0);
        assert_eq!(w.mask(), 1);
        w.add_coin(w.hero.x, w.hero.y).unwrap();
        w.move_by(0.0, 0.0);
        assert_eq!(w.mask(), 5);
    }

    #[test]
    fn levels_have_a_bounded_variable_number_of_goals() {
        let mut w = World::empty(12.0, FLOOR).unwrap();
        assert_eq!((w.coins.len(), w.score()), (0, 0));
        for n in 1..=MAX_COINS {
            w.add_coin(12.0 + n as f64 * 5.0, FLOOR).unwrap();
        }
        assert!(w.add_coin(12.0, FLOOR).is_err());
        w.move_by(45.0, 0.0);
        assert!(w.score() >= 9);
        w.move_by(500.0, 0.0);
        assert_eq!(w.mask(), u64::MAX);
    }

    #[test]
    fn same_fall_for_split_and_whole_frames() {
        let mut a = World::classic();
        let mut b = World::classic();
        a.set_gravity(900.0).unwrap();
        b.set_gravity(900.0).unwrap();
        a.advance(0.2);
        for dt in [0.016, 0.083, 0.101] {
            b.advance(dt);
        }
        assert_eq!((a.hero.y, a.hero.vy), (b.hero.y, b.hero.vy));
        assert!((a.hero.y - 168.0).abs() < 1e-8);
        assert_eq!(a.hero.vy, 180.0);
        a.set_gravity(0.0).unwrap();
        a.advance(0.1);
        assert_eq!((a.hero.y, a.hero.vy), (b.hero.y, 0.0));
    }

    #[test]
    fn landing_jump_no_air_jump_and_ceiling() {
        let mut w = World::classic();
        w.set_gravity(900.0).unwrap();
        for _ in 0..4 {
            w.advance(0.25);
        }
        assert_eq!((w.hero.y, w.hero.vy), (FLOOR, 0.0));
        w.jump(600.0).unwrap();
        w.advance(0.1);
        assert!(w.hero.y < FLOOR && w.hero.vy < 0.0);
        let before = w.hero.vy;
        w.jump(800.0).unwrap();
        assert_eq!(w.hero.vy, before);
        for _ in 0..10 {
            w.advance(0.25);
        }
        assert!(w.grounded());
        w.jump(10_000.0).unwrap();
        w.advance(0.03);
        assert_eq!((w.hero.y, w.hero.vy), (TOP, 0.0));
        w.advance(0.01);
        assert!(w.hero.y > TOP && w.hero.vy > 0.0);
    }

    #[test]
    fn reject_invalid_inputs_before_mutating_the_world() {
        let mut w = World::classic();
        assert!(World::empty(f64::NAN, 50.0).is_err());
        assert!(w.add_coin(409.0, 100.0).is_err());
        assert!(w.set_gravity(-1.0).is_err());
        assert!(w.set_gravity(f64::INFINITY).is_err());
        assert!(w.jump(0.0).is_err());
        assert_eq!((w.coins.len(), w.hero.gravity, w.hero.vy), (5, 0.0, 0.0));
    }

    #[test]
    fn platforms_support_landing_jumping_walking_off_ceiling_and_walls() {
        let mut w = World::empty(100.0, 120.0).unwrap();
        w.add_platform(60.0, 200.0, 120.0, 16.0).unwrap();
        w.add_platform(220.0, 160.0, 20.0, 80.0).unwrap();
        w.set_gravity(900.0).unwrap();

        for _ in 0..4 {
            w.advance(0.2);
        }
        assert!(w.grounded());
        assert_eq!((w.hero.y, w.hero.vy), (200.0 - MARGIN, 0.0));

        // Walk along the top of the platform and jump from it.
        w.move_by(40.0, 0.0);
        assert!(w.grounded());
        w.jump(500.0).unwrap();
        w.advance(0.05);
        assert!(!w.grounded() && w.hero.y < 200.0 - MARGIN);
        for _ in 0..8 {
            w.advance(0.2);
        }
        assert!(w.grounded() && w.hero.y == 200.0 - MARGIN);

        // Walk off the right edge -> falls to the floor.
        w.move_by(60.0, 0.0);
        assert!(!w.grounded());
        for _ in 0..4 {
            w.advance(0.2);
        }
        assert!(w.grounded() && w.hero.y == FLOOR);

        // Side wall blocks horizontal motion.
        w.place(195.0, 190.0).unwrap();
        w.move_by(100.0, 0.0);
        assert_eq!(w.hero.x, 220.0 - MARGIN);

        // Jumping under a platform hits its underside and zeroes vy.
        w.place(100.0, FLOOR).unwrap();
        w.jump(1000.0).unwrap();
        w.advance(0.2);
        assert!(w.hero.y >= 200.0 + 16.0 + MARGIN);
    }

    #[test]
    fn platforms_validate_bounds_and_capacity() {
        let mut w = World::empty(50.0, 150.0).unwrap();
        assert!(w.add_platform(-1.0, 100.0, 50.0, 10.0).is_err());
        assert!(w.add_platform(400.0, 100.0, 50.0, 10.0).is_err());
        assert!(w.add_platform(10.0, 100.0, 4.0, 10.0).is_err());
        assert!(w.add_platform(10.0, 100.0, 50.0, 2.0).is_err());
        for i in 0..MAX_PLATFORMS {
            w.add_platform((i as f64) * 10.0, 200.0, 10.0, 10.0)
                .unwrap();
        }
        assert!(w.add_platform(10.0, 100.0, 20.0, 10.0).is_err());
    }
}
