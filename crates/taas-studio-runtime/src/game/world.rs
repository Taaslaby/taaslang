//! Bodies and static geometry only. No VM, input, renderer or wall clock here.
//! Every object owns one body; there is no special player or pickup type.
pub(crate) const DEFAULT_WIDTH: f64 = 420.0;
pub(crate) const DEFAULT_HEIGHT: f64 = 300.0;
const WORLD_LIMIT: f64 = 16_384.0;
const EPS: f64 = 1e-9;
const STEP_US: u32 = 10_000;
const STEP: f64 = STEP_US as f64 / 1_000_000.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Rect {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
}

/// World edges plus every solid platform, rebuilt from the objects on demand.
/// Moving or deleting a platform object therefore needs no separate update.
pub(crate) struct Terrain {
    pub(crate) width: f64,
    pub(crate) height: f64,
    pub(crate) platforms: Vec<Rect>,
}

pub(crate) fn check_world(width: f64, height: f64) -> Result<(), String> {
    if !(DEFAULT_WIDTH..=WORLD_LIMIT).contains(&width)
        || !(DEFAULT_HEIGHT..=WORLD_LIMIT).contains(&height)
        || width.fract() != 0.0
        || height.fract() != 0.0
    {
        return Err("эйгэ: целая ширина 420…16384, высота 300…16384".into());
    }
    Ok(())
}

#[derive(Clone)]
pub(crate) struct Body {
    pub(crate) x: f64,
    pub(crate) y: f64,
    /// Half extents of the axis-aligned touch and collision box.
    pub(crate) hw: f64,
    pub(crate) hh: f64,
    pub(crate) gravity: f64,
    pub(crate) vx: f64,
    pub(crate) vy: f64,
    /// Blocked by platforms even without gravity (top-down walls).
    pub(crate) solid: bool,
    remainder_us: u32,
}

impl Body {
    pub(crate) fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self {
            x,
            y,
            hw: width / 2.0,
            hh: height / 2.0,
            gravity: 0.0,
            vx: 0.0,
            vy: 0.0,
            solid: false,
            remainder_us: 0,
        }
    }

    /// Physical bodies collide with platforms and integrate their velocity.
    pub(crate) fn physical(&self) -> bool {
        self.solid || self.gravity > 0.0
    }

    pub(crate) fn rect(&self) -> Rect {
        Rect {
            x: self.x - self.hw,
            y: self.y - self.hh,
            width: self.hw * 2.0,
            height: self.hh * 2.0,
        }
    }

    /// Inclusive: a shared edge or corner counts as touching.
    pub(crate) fn touches(&self, other: &Body) -> bool {
        (self.x - other.x).abs() <= self.hw + other.hw + EPS
            && (self.y - other.y).abs() <= self.hh + other.hh + EPS
    }

    pub(crate) fn check_inside(&self, terrain: &Terrain) -> Result<(), String> {
        if !(self.hw..=terrain.width - self.hw).contains(&self.x)
            || !(self.hh..=terrain.height - self.hh).contains(&self.y)
        {
            return Err(format!(
                "Точка вне мира: рамка объекта должна целиком помещаться в {} × {}",
                terrain.width, terrain.height
            ));
        }
        Ok(())
    }

    pub(crate) fn check_fit(&self, terrain: &Terrain) -> Result<(), String> {
        self.check_inside(terrain)?;
        if terrain.platforms.iter().any(|p| self.overlaps(p)) {
            return Err("Объект с физикой нельзя поставить внутрь платформы.".into());
        }
        Ok(())
    }

    fn overlaps(&self, p: &Rect) -> bool {
        self.x + self.hw > p.x + EPS
            && self.x - self.hw < p.x + p.width - EPS
            && self.y + self.hh > p.y + EPS
            && self.y - self.hh < p.y + p.height - EPS
    }

    /// One teleport rule for every body: a physical body may not land inside
    /// a platform, and on refusal the old position is kept.
    pub(crate) fn teleport(&mut self, terrain: &Terrain, x: f64, y: f64) -> Result<(), String> {
        let old = (self.x, self.y);
        (self.x, self.y) = (x, y);
        let result = if self.physical() {
            self.check_fit(terrain)
        } else {
            self.check_inside(terrain)
        };
        if let Err(reason) = result {
            (self.x, self.y) = old;
            return Err(reason);
        }
        self.vy = 0.0;
        self.remainder_us = 0;
        Ok(())
    }

    pub(crate) fn resize(
        &mut self,
        terrain: &Terrain,
        width: f64,
        height: f64,
    ) -> Result<(), String> {
        if !(2.0..=1024.0).contains(&width) || !(2.0..=1024.0).contains(&height) {
            return Err("рамка: ширина и высота от 2 до 1024".into());
        }
        let old = (self.hw, self.hh);
        (self.hw, self.hh) = (width / 2.0, height / 2.0);
        let result = if self.physical() {
            self.check_fit(terrain)
        } else {
            self.check_inside(terrain)
        };
        if let Err(reason) = result {
            (self.hw, self.hh) = old;
            return Err(reason);
        }
        Ok(())
    }

    /// A command step. Non-physical bodies pass through platforms but stay in the world.
    pub(crate) fn step(&mut self, terrain: &Terrain, dx: f64, dy: f64) {
        if self.physical() {
            self.move_by(terrain, dx, dy);
        } else {
            self.x = (self.x + dx).clamp(self.hw, terrain.width - self.hw);
            self.y = (self.y + dy).clamp(self.hh, terrain.height - self.hh);
        }
    }

    // Axis-separated sweep: horizontal first, then vertical, both against
    // the faces a body actually crosses. Never tunnels through a platform.
    fn move_by(&mut self, terrain: &Terrain, dx: f64, dy: f64) {
        let (x0, y0) = (self.x, self.y);
        let (hw, hh) = (self.hw, self.hh);
        let mut nx = (x0 + dx).clamp(hw, terrain.width - hw);
        for p in &terrain.platforms {
            if y0 + hh > p.y + EPS && y0 - hh < p.y + p.height - EPS {
                if nx > x0 && x0 + hw <= p.x + EPS && nx + hw > p.x {
                    nx = nx.min(p.x - hw);
                } else if nx < x0 && x0 - hw >= p.x + p.width - EPS && nx - hw < p.x + p.width {
                    nx = nx.max(p.x + p.width + hw);
                }
            }
        }
        nx = nx.clamp(hw, terrain.width - hw);
        if nx != x0 + dx {
            self.vx = 0.0;
        }

        let mut ny = (y0 + dy).clamp(hh, terrain.height - hh);
        let mut floor = ny == terrain.height - hh;
        let mut ceiling = ny == hh;
        for p in &terrain.platforms {
            if nx + hw > p.x + EPS && nx - hw < p.x + p.width - EPS {
                if ny > y0 && y0 + hh <= p.y + EPS && ny + hh >= p.y {
                    let top = p.y - hh;
                    if top <= ny {
                        ny = top;
                        floor = true;
                    }
                } else if ny < y0 && y0 - hh >= p.y + p.height - EPS && ny - hh <= p.y + p.height {
                    let bottom = p.y + p.height + hh;
                    if bottom >= ny {
                        ny = bottom;
                        ceiling = true;
                    }
                }
            }
        }
        self.x = nx;
        self.y = ny.clamp(hh, terrain.height - hh);
        if (floor && self.vy > 0.0) || (ceiling && self.vy < 0.0) {
            self.vy = 0.0;
        }
    }

    pub(crate) fn grounded(&self, terrain: &Terrain) -> bool {
        if !self.physical() || self.vy < 0.0 {
            return false;
        }
        if (self.y - (terrain.height - self.hh)).abs() < 1e-6 {
            return true;
        }
        terrain.platforms.iter().any(|p| {
            (self.y - (p.y - self.hh)).abs() < 1e-6
                && self.x + self.hw > p.x + EPS
                && self.x - self.hw < p.x + p.width - EPS
        })
    }

    pub(crate) fn set_gravity(&mut self, terrain: &Terrain, g: f64) -> Result<(), String> {
        if !(0.0..=10_000.0).contains(&g) {
            return Err("физика: ускорение от 0 до 10000 пикселей/с²".into());
        }
        let old = self.gravity;
        self.gravity = g;
        if self.physical() {
            if let Err(reason) = self.check_fit(terrain) {
                self.gravity = old;
                return Err(reason);
            }
        }
        if g == 0.0 {
            self.vy = 0.0;
            self.remainder_us = 0;
        }
        Ok(())
    }

    pub(crate) fn set_solid(&mut self, terrain: &Terrain, solid: bool) -> Result<(), String> {
        let old = self.solid;
        self.solid = solid;
        if self.physical() {
            if let Err(reason) = self.check_fit(terrain) {
                self.solid = old;
                return Err(reason);
            }
        }
        Ok(())
    }

    pub(crate) fn jump(&mut self, terrain: &Terrain, speed: f64) -> Result<(), String> {
        if !(speed > 0.0 && speed <= 10_000.0) {
            return Err("ыстан: скорость больше 0 и не больше 10000 пикселей/с".into());
        }
        if self.gravity == 0.0 {
            return Err("ыстан: сначала включите объекту физику с тяжестью".into());
        }
        if self.grounded(terrain) {
            self.vy = -speed;
        }
        Ok(())
    }

    // The host supplies 0 < dt <= 0.25 seconds. Fixed 10 ms slices keep the
    // path independent of how the host splits time.
    pub(crate) fn advance(&mut self, terrain: &Terrain, dt: f64) {
        if !self.physical() {
            return;
        }
        self.remainder_us += (dt * 1_000_000.0).round() as u32;
        let ticks = self.remainder_us / STEP_US;
        self.remainder_us %= STEP_US;
        for _ in 0..ticks {
            let rests = self.grounded(terrain);
            if rests && self.vx == 0.0 {
                break;
            }
            let dx = self.vx * STEP;
            let dy = if rests {
                0.0
            } else if self.gravity == 0.0 {
                self.vy * STEP
            } else {
                let dy = (self.vy + 0.5 * self.gravity * STEP) * STEP;
                self.vy += self.gravity * STEP;
                dy
            };
            self.move_by(terrain, dx, dy);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn terrain(platforms: Vec<Rect>) -> Terrain {
        Terrain {
            width: 420.0,
            height: 300.0,
            platforms,
        }
    }

    #[test]
    fn falling_lands_on_a_platform_walks_off_and_hits_walls_and_ceiling() {
        let t = terrain(vec![Rect {
            x: 100.0,
            y: 200.0,
            width: 100.0,
            height: 20.0,
        }]);
        let mut b = Body::new(150.0, 100.0, 24.0, 24.0);
        b.set_gravity(&t, 900.0).unwrap();
        for _ in 0..8 {
            b.advance(&t, 0.25);
        }
        assert!(b.grounded(&t));
        assert_eq!(b.y, 188.0);
        b.step(&t, 100.0, 0.0);
        assert!(!b.grounded(&t));
        for _ in 0..8 {
            b.advance(&t, 0.25);
        }
        assert_eq!(b.y, 288.0);
        b.step(&t, -200.0, 0.0);
        // The platform blocks the walk under it only if the body overlaps vertically.
        assert_eq!(b.x, 50.0);
        b.teleport(&t, 150.0, 240.0).unwrap();
        b.vy = -500.0;
        b.advance(&t, 0.1);
        // Stopped under the platform, then fell back a little.
        assert!(
            b.y > 231.99 && b.y < 236.0 && b.vy >= 0.0,
            "{} {}",
            b.y,
            b.vy
        );
    }

    #[test]
    fn non_physical_bodies_pass_through_and_teleport_refuses_to_embed_a_physical_one() {
        let t = terrain(vec![Rect {
            x: 100.0,
            y: 100.0,
            width: 100.0,
            height: 100.0,
        }]);
        let mut ghost = Body::new(50.0, 150.0, 32.0, 32.0);
        ghost.step(&t, 100.0, 0.0);
        assert_eq!(ghost.x, 150.0);
        ghost.teleport(&t, 150.0, 150.0).unwrap();
        let mut solid = Body::new(50.0, 150.0, 32.0, 32.0);
        solid.set_solid(&t, true).unwrap();
        assert!(solid.teleport(&t, 150.0, 150.0).is_err());
        assert_eq!((solid.x, solid.y), (50.0, 150.0));
        solid.step(&t, 100.0, 0.0);
        assert_eq!(solid.x, 84.0);
        assert!(solid.teleport(&t, 5.0, 150.0).is_err());
    }

    #[test]
    fn horizontal_velocity_integrates_on_the_ground_and_stops_at_a_wall() {
        let t = terrain(vec![Rect {
            x: 300.0,
            y: 200.0,
            width: 20.0,
            height: 100.0,
        }]);
        let mut b = Body::new(100.0, 284.0, 32.0, 32.0);
        b.set_gravity(&t, 900.0).unwrap();
        b.vx = 100.0;
        b.advance(&t, 0.5);
        assert!((b.x - 150.0).abs() < 1e-9 && b.y == 284.0);
        b.advance(&t, 5.0f64.min(0.25));
        for _ in 0..10 {
            b.advance(&t, 0.25);
        }
        assert_eq!((b.x, b.vx), (284.0, 0.0));
    }
}
