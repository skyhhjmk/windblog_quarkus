//! ELV Lab shared physics core.
//!
//! Compiled to `wasm32-unknown-unknown` with a small C ABI and no external
//! dependencies. The browser loads it as a plain `WebAssembly.Module` (no
//! wasm-bindgen glue) and falls back to `assets/js/elv-core.js` when WASM is
//! unavailable. Every exported function is also covered by the `cargo test`
//! suite below so the JS fallback and the WASM build can be held to the same
//! numbers.
//!
//! Exports
//! -------
//! - `elv_version() -> u32`
//! - `elv_alloc(size) -> *mut u8`, `elv_free(ptr, size)`
//! - `elv_solve_linear(n, a, b, x) -> i32`
//! - `elv_three_phase(connection, v_ll, za, zb, zc, zn, out) -> i32`
//! - `elv_battery_discharge(load_w, v_nominal, ah, peukert_k, dod_limit,
//!    inv_eff, age_factor, temp_c, chemistry, out, max_samples) -> i32`
//!
//! All buffers passed from JS are flat `f64` arrays. Allocation returns
//! 8-byte aligned memory so JS can wrap it with `Float64Array` directly.

use core::slice;
use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};

const HEAP_ALIGN: usize = 8;
const DEG2RAD: f64 = core::f64::consts::PI / 180.0;
const THREE_PHASE_OUT_LEN: usize = 24;
const BATTERY_SAMPLE_STRIDE: usize = 5;

// ---------------------------------------------------------------------------
// Memory helpers
// ---------------------------------------------------------------------------

fn heap_layout(size: usize) -> Option<(usize, Layout)> {
    let requested = size.max(HEAP_ALIGN);
    let aligned = (requested + HEAP_ALIGN - 1) & !(HEAP_ALIGN - 1);
    Layout::from_size_align(aligned, HEAP_ALIGN)
        .ok()
        .map(|layout| (aligned, layout))
}

/// Allocates `size` bytes with 8-byte alignment. Returns null on failure.
#[no_mangle]
pub extern "C" fn elv_alloc(size: usize) -> *mut u8 {
    match heap_layout(size) {
        Some((_, layout)) => unsafe { raw_alloc(layout) },
        None => core::ptr::null_mut(),
    }
}

/// Frees memory previously returned by [`elv_alloc`] with the same size.
#[no_mangle]
pub extern "C" fn elv_free(ptr: *mut u8, size: usize) {
    if ptr.is_null() {
        return;
    }
    if let Some((_, layout)) = heap_layout(size) {
        unsafe { raw_dealloc(ptr, layout) };
    }
}

#[no_mangle]
pub extern "C" fn elv_version() -> u32 {
    1
}

// ---------------------------------------------------------------------------
// Dense linear solver (Gaussian elimination with partial pivoting)
// ---------------------------------------------------------------------------

fn solve_linear_dense(n: usize, a: &[f64], b: &[f64]) -> Option<Vec<f64>> {
    if n == 0 || a.len() < n * n || b.len() < n {
        return None;
    }
    let mut m = a[..n * n].to_vec();
    let mut rhs = b[..n].to_vec();

    let mut scale = 0.0_f64;
    for &value in &m {
        if !value.is_finite() {
            return None;
        }
        scale = scale.max(value.abs());
    }
    if !rhs.iter().all(|v| v.is_finite()) {
        return None;
    }
    let eps = 1e-12 * scale.max(1.0);

    for col in 0..n {
        let mut pivot_row = col;
        let mut pivot_abs = m[col * n + col].abs();
        for row in (col + 1)..n {
            let candidate = m[row * n + col].abs();
            if candidate > pivot_abs {
                pivot_abs = candidate;
                pivot_row = row;
            }
        }
        if pivot_abs <= eps || !pivot_abs.is_finite() {
            return None;
        }
        if pivot_row != col {
            for k in col..n {
                m.swap(col * n + k, pivot_row * n + k);
            }
            rhs.swap(col, pivot_row);
        }

        let pivot = m[col * n + col];
        for row in (col + 1)..n {
            let factor = m[row * n + col] / pivot;
            if factor == 0.0 {
                continue;
            }
            m[row * n + col] = 0.0;
            for k in (col + 1)..n {
                m[row * n + k] -= factor * m[col * n + k];
            }
            rhs[row] -= factor * rhs[col];
        }
    }

    let mut x = vec![0.0_f64; n];
    for row in (0..n).rev() {
        let mut sum = rhs[row];
        for k in (row + 1)..n {
            sum -= m[row * n + k] * x[k];
        }
        let diagonal = m[row * n + row];
        if diagonal.abs() <= eps {
            return None;
        }
        x[row] = sum / diagonal;
    }
    if x.iter().all(|v| v.is_finite()) {
        Some(x)
    } else {
        None
    }
}

/// Solves `A x = b` for a dense `n x n` row-major matrix.
///
/// Return codes: `0` success, `-1` singular or non-finite, `-2` invalid
/// arguments. `a`, `b` and `x` must be distinct 8-byte aligned buffers.
#[no_mangle]
pub extern "C" fn elv_solve_linear(
    n: usize,
    a_ptr: *const f64,
    b_ptr: *const f64,
    x_ptr: *mut f64,
) -> i32 {
    if n == 0 || n > 4096 || a_ptr.is_null() || b_ptr.is_null() || x_ptr.is_null() {
        return -2;
    }
    let Some(total) = n.checked_mul(n) else {
        return -2;
    };
    let a = unsafe { slice::from_raw_parts(a_ptr, total) };
    let b = unsafe { slice::from_raw_parts(b_ptr, n) };
    match solve_linear_dense(n, a, b) {
        Some(x) => {
            unsafe { slice::from_raw_parts_mut(x_ptr, n) }.copy_from_slice(&x);
            0
        }
        None => -1,
    }
}

// ---------------------------------------------------------------------------
// Complex arithmetic and three-phase phasor solver
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
struct Complex {
    re: f64,
    im: f64,
}

impl Complex {
    const ZERO: Complex = Complex { re: 0.0, im: 0.0 };

    fn new(re: f64, im: f64) -> Self {
        Complex { re, im }
    }

    fn from_polar(magnitude: f64, angle_rad: f64) -> Self {
        Complex {
            re: magnitude * angle_rad.cos(),
            im: magnitude * angle_rad.sin(),
        }
    }

    fn add(self, other: Complex) -> Self {
        Complex::new(self.re + other.re, self.im + other.im)
    }

    fn sub(self, other: Complex) -> Self {
        Complex::new(self.re - other.re, self.im - other.im)
    }

    fn mul(self, other: Complex) -> Self {
        Complex::new(
            self.re * other.re - self.im * other.im,
            self.re * other.im + self.im * other.re,
        )
    }

    fn scale(self, factor: f64) -> Self {
        Complex::new(self.re * factor, self.im * factor)
    }

    fn conj(self) -> Self {
        Complex::new(self.re, -self.im)
    }

    fn norm_sq(self) -> f64 {
        self.re * self.re + self.im * self.im
    }

    fn abs(self) -> f64 {
        self.norm_sq().sqrt()
    }

    fn div(self, other: Complex) -> Self {
        let denom = other.norm_sq();
        if denom < 1e-18 || !denom.is_finite() {
            Complex::ZERO
        } else {
            Complex::new(
                (self.re * other.re + self.im * other.im) / denom,
                (self.im * other.re - self.re * other.im) / denom,
            )
        }
    }
}

fn safe_impedance(re: f64, im: f64) -> Complex {
    if !re.is_finite() || !im.is_finite() {
        return Complex::new(1.0e6, 0.0);
    }
    let z = Complex::new(re, im);
    let magnitude = z.abs();
    if magnitude < 1.0e-6 {
        if magnitude < 1.0e-12 {
            Complex::new(1.0e-6, 0.0)
        } else {
            z.scale(1.0e-6 / magnitude)
        }
    } else {
        z
    }
}

fn source_phase_voltages(v_ll: f64) -> [Complex; 3] {
    let v_phase = v_ll / 3.0_f64.sqrt();
    [
        Complex::from_polar(v_phase, 0.0),
        Complex::from_polar(v_phase, -120.0 * DEG2RAD),
        Complex::from_polar(v_phase, 120.0 * DEG2RAD),
    ]
}

fn phase_power(voltage: Complex, current: Complex) -> (f64, f64) {
    let s = voltage.mul(current.conj());
    (s.re, s.im)
}

fn current_unbalance(currents: &[Complex; 3]) -> f64 {
    let magnitudes = [
        currents[0].abs(),
        currents[1].abs(),
        currents[2].abs(),
    ];
    let average = (magnitudes[0] + magnitudes[1] + magnitudes[2]) / 3.0;
    if average <= 1e-9 {
        return 0.0;
    }
    let max_deviation = magnitudes
        .iter()
        .map(|m| (m - average).abs())
        .fold(0.0_f64, f64::max);
    100.0 * max_deviation / average
}

fn star_circuit(
    v_ll: f64,
    za: Complex,
    zb: Complex,
    zc: Complex,
    zn_re: f64,
    zn_im: f64,
) -> [f64; THREE_PHASE_OUT_LEN] {
    let sources = source_phase_voltages(v_ll);
    let ya = Complex::new(1.0, 0.0).div(za);
    let yb = Complex::new(1.0, 0.0).div(zb);
    let yc = Complex::new(1.0, 0.0).div(zc);
    let y_sum = ya.add(yb).add(yc);
    let numerator = ya.mul(sources[0]).add(yb.mul(sources[1])).add(yc.mul(sources[2]));

    // zn_re < 0 models a broken neutral; |zn| ~ 0 models an ideal neutral.
    let neutral_open = zn_re < 0.0;
    let neutral_ideal = !neutral_open && {
        let zn = Complex::new(zn_re, zn_im);
        zn.abs() < 1.0e-9
    };

    let neutral_voltage = if neutral_ideal {
        Complex::ZERO
    } else if neutral_open {
        numerator.div(y_sum)
    } else {
        let zn = Complex::new(zn_re, zn_im);
        let y_n = Complex::new(1.0, 0.0).div(zn);
        numerator.div(y_sum.add(y_n))
    };

    let v_a = sources[0].sub(neutral_voltage);
    let v_b = sources[1].sub(neutral_voltage);
    let v_c = sources[2].sub(neutral_voltage);
    let i_a = ya.mul(v_a);
    let i_b = yb.mul(v_b);
    let i_c = yc.mul(v_c);
    let i_n = i_a.add(i_b).add(i_c);

    let (p_a, q_a) = phase_power(v_a, i_a);
    let (p_b, q_b) = phase_power(v_b, i_b);
    let (p_c, q_c) = phase_power(v_c, i_c);
    let p_total = p_a + p_b + p_c;
    let q_total = q_a + q_b + q_c;
    let s_total = (p_total * p_total + q_total * q_total).sqrt();
    let power_factor = if s_total > 1e-9 { p_total / s_total } else { 0.0 };
    let unbalance = current_unbalance(&[i_a, i_b, i_c]);

    [
        i_a.re, i_a.im, i_b.re, i_b.im, i_c.re, i_c.im, i_n.re, i_n.im,
        p_a, q_a, p_b, q_b, p_c, q_c,
        p_total, q_total, s_total, power_factor, unbalance,
        neutral_voltage.re, neutral_voltage.im,
        v_a.abs(), v_b.abs(), v_c.abs(),
    ]
}

fn delta_circuit(
    v_ll: f64,
    z_ab: Complex,
    z_bc: Complex,
    z_ca: Complex,
) -> [f64; THREE_PHASE_OUT_LEN] {
    let sources = source_phase_voltages(v_ll);
    let e_ab = sources[0].sub(sources[1]);
    let e_bc = sources[1].sub(sources[2]);
    let e_ca = sources[2].sub(sources[0]);

    let i_ab = e_ab.div(z_ab);
    let i_bc = e_bc.div(z_bc);
    let i_ca = e_ca.div(z_ca);

    let i_a = i_ab.sub(i_ca);
    let i_b = i_bc.sub(i_ab);
    let i_c = i_ca.sub(i_bc);

    let (p_ab, q_ab) = phase_power(e_ab, i_ab);
    let (p_bc, q_bc) = phase_power(e_bc, i_bc);
    let (p_ca, q_ca) = phase_power(e_ca, i_ca);

    let p_total = p_ab + p_bc + p_ca;
    let q_total = q_ab + q_bc + q_ca;
    let s_total = (p_total * p_total + q_total * q_total).sqrt();
    let power_factor = if s_total > 1e-9 { p_total / s_total } else { 0.0 };
    let unbalance = current_unbalance(&[i_a, i_b, i_c]);

    [
        i_a.re, i_a.im, i_b.re, i_b.im, i_c.re, i_c.im, 0.0, 0.0,
        p_ab, q_ab, p_bc, q_bc, p_ca, q_ca,
        p_total, q_total, s_total, power_factor, unbalance,
        0.0, 0.0,
        e_ab.abs(), e_bc.abs(), e_ca.abs(),
    ]
}

/// Computes an unbalanced three-phase network.
///
/// `connection`: `0` = star (wye) with neutral impedance `zn`; `1` = delta
/// with branch impedances `z_ab`, `z_bc`, `z_ca` (zn ignored). `v_ll` is the
/// line-to-line RMS voltage. For star, a negative `zn_re` models a broken
/// neutral and `zn ~ 0` models an ideal neutral conductor.
///
/// `out` receives 24 `f64` values:
/// `[Ia_re, Ia_im, Ib_re, Ib_im, Ic_re, Ic_im, In_re, In_im,
///   Pa, Qa, Pb, Qb, Pc, Qc, P_total, Q_total, S_total, PF, unbalance_pct,
///   Vn_re, Vn_im, Va_mag, Vb_mag, Vc_mag]`.
/// For delta, `Pa/Pb/Pc` are the three branch powers and `Va..Vc_mag` are the
/// three line-to-line magnitudes. Return codes: `0` success, `-1` invalid.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn elv_three_phase(
    connection: u32,
    v_ll: f64,
    za_re: f64,
    za_im: f64,
    zb_re: f64,
    zb_im: f64,
    zc_re: f64,
    zc_im: f64,
    zn_re: f64,
    zn_im: f64,
    out_ptr: *mut f64,
) -> i32 {
    if out_ptr.is_null() || !v_ll.is_finite() || v_ll <= 0.0 {
        return -1;
    }
    let za = safe_impedance(za_re, za_im);
    let zb = safe_impedance(zb_re, zb_im);
    let zc = safe_impedance(zc_re, zc_im);

    let result = if connection == 1 {
        delta_circuit(v_ll, za, zb, zc)
    } else {
        star_circuit(v_ll, za, zb, zc, zn_re, zn_im)
    };
    if result.iter().any(|v| !v.is_finite()) {
        return -1;
    }
    unsafe { slice::from_raw_parts_mut(out_ptr, THREE_PHASE_OUT_LEN) }.copy_from_slice(&result);
    0
}

// ---------------------------------------------------------------------------
// UPS / battery discharge simulation
// ---------------------------------------------------------------------------

/// Seconds of simulated time per integration step.
const BATTERY_DT: f64 = 1.0;
/// Hard cap: 48 hours of simulated discharge.
const BATTERY_MAX_STEPS: u32 = 172_800;
/// 0 = lead-acid / AGM, 1 = LiFePO4.
const CHEM_LEAD_ACID: u32 = 0;
const CHEM_LIFEPO4: u32 = 1;

fn clamp_unit(value: f64, low: f64, high: f64) -> f64 {
    if !value.is_finite() {
        return (low + high) * 0.5;
    }
    value.max(low).min(high)
}

fn ocv_factor(chemistry: u32, soc: f64) -> f64 {
    let soc = soc.clamp(0.0, 1.0);
    match chemistry {
        CHEM_LIFEPO4 => {
            // 3.2 V nominal cell: 3.4 V full -> 3.25 V plateau -> 2.9 V empty.
            if soc >= 0.9 {
                1.016 + ((soc - 0.9) / 0.1) * (1.064 - 1.016)
            } else if soc >= 0.2 {
                1.016
            } else {
                0.906 + (soc / 0.2) * (1.016 - 0.906)
            }
        }
        _ => {
            // 12 V nominal block: 12.9 V full (1.075) -> 11.0 V empty (0.9167).
            0.9167 + 0.1583 * soc
        }
    }
}

fn temperature_derate(chemistry: u32, temp_c: f64) -> f64 {
    let temp = if temp_c.is_finite() { temp_c } else { 25.0 };
    match chemistry {
        CHEM_LIFEPO4 => {
            if temp < 0.0 {
                (1.0 + 0.02 * temp).clamp(0.5, 1.0)
            } else if temp > 45.0 {
                (1.0 - 0.004 * (temp - 45.0)).clamp(0.8, 1.0)
            } else {
                1.0
            }
        }
        _ => {
            if temp < 25.0 {
                (1.0 - 0.01 * (25.0 - temp)).clamp(0.55, 1.0)
            } else {
                (1.0 + 0.002 * (temp - 25.0)).clamp(1.0, 1.03)
            }
        }
    }
}

fn pack_internal_resistance(
    chemistry: u32,
    v_nominal_pack: f64,
    ah_pack: f64,
    age_factor: f64,
    temp_c: f64,
) -> f64 {
    let capacity_scale = 100.0 / ah_pack.max(1.0);
    let aging_scale = 1.0 / age_factor.max(0.3);
    match chemistry {
        CHEM_LIFEPO4 => 0.006 * (v_nominal_pack / 12.8) * capacity_scale * aging_scale,
        _ => {
            let temp = if temp_c.is_finite() { temp_c } else { 25.0 };
            let cold = 1.0 + 0.004 * (25.0 - temp).max(0.0);
            0.012 * (v_nominal_pack / 12.0) * capacity_scale * aging_scale * cold
        }
    }
}

/// Simulates a constant-power discharge of a UPS battery pack.
///
/// Inputs:
/// - `load_w`: constant inverter AC output load (W)
/// - `v_nominal_pack`: nominal pack voltage (V), e.g. 192 V for 16 x 12 V AGM
///   blocks or 51.2 V for 4 x 12.8 V LiFePO4 blocks
/// - `ah_pack`: rated pack capacity (Ah), already multiplied by parallel strings
/// - `peukert_k`: Peukert exponent (1.0 ideal, ~1.15 AGM, ~1.05 LiFePO4)
/// - `dod_limit`: usable depth of discharge (0.5 AGM, 0.8 LiFePO4)
/// - `inv_eff`: inverter efficiency (0..1)
/// - `age_factor`: capacity retention factor (0.3..1.0)
/// - `temp_c`: ambient temperature (deg C)
/// - `chemistry`: 0 = lead-acid / AGM, 1 = LiFePO4
/// - `out`: sample buffer, 5 f64 per sample:
///   `[time_s, pack_voltage_v, soc_fraction, load_w, battery_current_a]`
/// - `max_samples`: capacity of `out` in samples (0 allowed when out is null)
///
/// Returns the simulated runtime in whole seconds (0 if the load collapses the
/// pack immediately, capped at 48 h), `-1` for invalid arguments, `-2` for a
/// non-positive load.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn elv_battery_discharge(
    load_w: f64,
    v_nominal_pack: f64,
    ah_pack: f64,
    peukert_k: f64,
    dod_limit: f64,
    inv_eff: f64,
    age_factor: f64,
    temp_c: f64,
    chemistry: u32,
    out_ptr: *mut f64,
    max_samples: usize,
) -> i32 {
    if !load_w.is_finite()
        || !v_nominal_pack.is_finite()
        || !ah_pack.is_finite()
        || v_nominal_pack <= 0.0
        || ah_pack <= 0.0
    {
        return -1;
    }
    if load_w <= 0.0 {
        return -2;
    }
    if max_samples > 0 && out_ptr.is_null() {
        return -1;
    }

    let chem = if chemistry == CHEM_LIFEPO4 {
        CHEM_LIFEPO4
    } else {
        CHEM_LEAD_ACID
    };
    let peukert = clamp_unit(peukert_k, 1.0, 1.6);
    let dod = clamp_unit(dod_limit, 0.05, 0.98);
    let efficiency = clamp_unit(inv_eff, 0.5, 1.0);
    let age = clamp_unit(age_factor, 0.3, 1.0);
    let temp = if temp_c.is_finite() { temp_c } else { 25.0 };

    let capacity_ref = ah_pack * age * temperature_derate(chem, temp);
    let i_ref = (capacity_ref / 10.0).max(1e-9);
    let p_battery = load_w / efficiency;
    let cutoff_voltage = v_nominal_pack * 0.875;
    let soc_floor = 1.0 - dod;

    let mut samples: Vec<[f64; BATTERY_SAMPLE_STRIDE]> = Vec::new();
    let mut soc = 1.0_f64;
    let mut time_s = 0.0_f64;
    let mut runtime_s = 0.0_f64;

    for step in 0..=BATTERY_MAX_STEPS {
        let ocv = v_nominal_pack * ocv_factor(chem, soc);
        let resistance = pack_internal_resistance(chem, v_nominal_pack, ah_pack, age, temp);

        let (current, terminal_voltage, collapsed) = if resistance > 1e-12 {
            let discriminant = ocv * ocv - 4.0 * resistance * p_battery;
            if discriminant < 0.0 {
                (0.0, 0.0, true)
            } else {
                let current = (ocv - discriminant.sqrt()) / (2.0 * resistance);
                let voltage = ocv - current * resistance;
                (current, voltage, false)
            }
        } else {
            let current = p_battery / ocv.max(1e-9);
            (current, ocv, false)
        };

        let store_due = step == 0 || time_s < 120.0 || step % 30 == 0;
        if store_due {
            samples.push([time_s, terminal_voltage, soc, load_w, current]);
        }

        let exhausted = collapsed || soc <= soc_floor || terminal_voltage <= cutoff_voltage;
        if exhausted || step == BATTERY_MAX_STEPS {
            if samples.last().map(|s| s[0]) != Some(time_s) {
                samples.push([time_s, terminal_voltage, soc, load_w, current]);
            }
            runtime_s = time_s;
            break;
        }

        let peukert_factor = if peukert > 1.0 && current > 0.0 {
            (current / i_ref).powf(peukert - 1.0).clamp(1e-6, 25.0)
        } else {
            1.0
        };
        // Capacity is rated in Ah, so one second of current costs
        // I * dt / (capacity_ah * 3600) of state of charge.
        let delta_soc =
            (current * BATTERY_DT / (capacity_ref * 3600.0)) * peukert_factor;
        soc = (soc - delta_soc).max(0.0);
        time_s += BATTERY_DT;
        runtime_s = time_s;
    }

    if max_samples > 0 {
        let total = samples.len();
        let write_count = total.min(max_samples);
        let out = unsafe { slice::from_raw_parts_mut(out_ptr, write_count * BATTERY_SAMPLE_STRIDE) };
        for index in 0..write_count {
            let source_index = if write_count == 1 {
                total - 1
            } else {
                (index * (total - 1)) / (write_count - 1)
            };
            let sample = samples[source_index];
            let base = index * BATTERY_SAMPLE_STRIDE;
            out[base..base + BATTERY_SAMPLE_STRIDE].copy_from_slice(&sample);
        }
    }

    let rounded = runtime_s.round();
    if !rounded.is_finite() || rounded <= 0.0 {
        0
    } else if rounded >= i32::MAX as f64 {
        i32::MAX
    } else {
        rounded as i32
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const EPS: f64 = 1e-6;

    fn assert_close(actual: f64, expected: f64, tolerance: f64) {
        assert!(
            (actual - expected).abs() <= tolerance,
            "expected {expected}, got {actual} (diff {})",
            (actual - expected).abs()
        );
    }

    #[test]
    fn version_is_reported() {
        assert_eq!(elv_version(), 1);
    }

    #[test]
    fn alloc_is_aligned_for_f64_access() {
        let ptr = elv_alloc(24);
        assert!(!ptr.is_null());
        assert_eq!(ptr as usize % 8, 0);
        elv_free(ptr, 24);
    }

    #[test]
    fn solve_linear_solves_small_system() {
        // 2x + y = 5, x + 3y = 10  ->  x = 1, y = 3
        let a = vec![2.0, 1.0, 1.0, 3.0];
        let b = vec![5.0, 10.0];
        let x = solve_linear_dense(2, &a, &b).expect("solvable");
        assert_close(x[0], 1.0, EPS);
        assert_close(x[1], 3.0, EPS);
    }

    #[test]
    fn solve_linear_handles_pivoting() {
        // Row 0 has a zero diagonal, forcing a pivot row swap:
        // y + 3z = 1, x + y + 2z = 3, 2x + 4y + 5z = 8 -> x = 2, y = 1, z = 0.
        let a = vec![0.0, 1.0, 3.0, 1.0, 1.0, 2.0, 2.0, 4.0, 5.0];
        let b = vec![1.0, 3.0, 8.0];
        let x = solve_linear_dense(3, &a, &b).expect("solvable");
        assert_close(x[0], 2.0, EPS);
        assert_close(x[1], 1.0, EPS);
        assert_close(x[2], 0.0, EPS);
    }

    #[test]
    fn solve_linear_detects_singular_matrix() {
        let a = vec![1.0, 2.0, 2.0, 4.0];
        let b = vec![1.0, 2.0];
        assert!(solve_linear_dense(2, &a, &b).is_none());
    }

    #[test]
    fn balanced_star_is_symmetric() {
        let mut out = [0.0_f64; THREE_PHASE_OUT_LEN];
        let rc = elv_three_phase(0, 380.0, 10.0, 0.0, 10.0, 0.0, 10.0, 0.0, 0.0, 0.0, out.as_mut_ptr());
        assert_eq!(rc, 0);
        let i_mag = (out[0] * out[0] + out[1] * out[1]).sqrt();
        let v_phase = 380.0 / 3.0_f64.sqrt();
        assert_close(i_mag, v_phase / 10.0, 1e-4);
        assert_close(out[14], 3.0 * v_phase * v_phase / 10.0, 1e-2);
        assert_close(out[15], 0.0, 1e-6);
        assert_close(out[16], out[14], 1e-6);
        assert_close(out[17], 1.0, 1e-9);
        assert_close(out[18], 0.0, 1e-6);
        assert_close(out[21], v_phase, 1e-4);
        assert_close((out[6] * out[6] + out[7] * out[7]).sqrt(), 0.0, 1e-6);
    }

    #[test]
    fn unbalanced_star_neutral_current_matches_kcl() {
        let mut out = [0.0_f64; THREE_PHASE_OUT_LEN];
        let rc = elv_three_phase(
            0, 400.0, 10.0, 0.0, 20.0, 0.0, 40.0, 0.0, 0.05, 0.0, out.as_mut_ptr(),
        );
        assert_eq!(rc, 0);
        let sum_re = out[0] + out[2] + out[4];
        let sum_im = out[1] + out[3] + out[5];
        assert_close(out[6], sum_re, 1e-9);
        assert_close(out[7], sum_im, 1e-9);
        assert_close(out[14], out[8] + out[10] + out[12], 1e-9);
        assert_close(out[15], 0.0, 1e-9);
        assert!(out[18] > 20.0, "unbalanced phase currents should be flagged");
        assert!(out[17] > 0.99 && out[17] <= 1.0);
    }

    #[test]
    fn open_neutral_shifts_load_voltage() {
        let mut out = [0.0_f64; THREE_PHASE_OUT_LEN];
        let rc = elv_three_phase(
            0, 380.0, 10.0, 0.0, 20.0, 0.0, 40.0, 0.0, -1.0, 0.0, out.as_mut_ptr(),
        );
        assert_eq!(rc, 0);
        let i_n_mag = (out[6] * out[6] + out[7] * out[7]).sqrt();
        assert!(i_n_mag < 1e-6, "broken neutral carries no current");
        let vn_mag = (out[19] * out[19] + out[20] * out[20]).sqrt();
        assert!(vn_mag > 1.0, "floating star point should move significantly");
        assert!((out[21] - out[22]).abs() > 1.0, "phase voltages must differ");
    }

    #[test]
    fn balanced_delta_matches_star_power() {
        let mut star = [0.0_f64; THREE_PHASE_OUT_LEN];
        let mut delta = [0.0_f64; THREE_PHASE_OUT_LEN];
        // Balanced star with Z=10 per phase is equivalent to delta with Z=30.
        assert_eq!(
            elv_three_phase(0, 380.0, 10.0, 0.0, 10.0, 0.0, 10.0, 0.0, 0.0, 0.0, star.as_mut_ptr()),
            0
        );
        assert_eq!(
            elv_three_phase(1, 380.0, 30.0, 0.0, 30.0, 0.0, 30.0, 0.0, 0.0, 0.0, delta.as_mut_ptr()),
            0
        );
        assert_close(star[14], delta[14], 1e-2);
        assert_close(star[16], delta[16], 1e-2);
        let line_current = (delta[0] * delta[0] + delta[1] * delta[1]).sqrt();
        assert_close(line_current, 3.0_f64.sqrt() * 380.0 / 30.0, 1e-4);
        assert_close(delta[18], 0.0, 1e-6);
        assert_close(delta[15], 0.0, 1e-6);
    }

    #[test]
    fn three_phase_rejects_invalid_inputs() {
        let mut out = [0.0_f64; THREE_PHASE_OUT_LEN];
        assert_eq!(
            elv_three_phase(0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.0, 0.0, out.as_mut_ptr()),
            -1
        );
        assert_eq!(
            elv_three_phase(0, 380.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.0, 0.0, core::ptr::null_mut()),
            -1
        );
    }

    #[test]
    fn battery_agm_runtime_is_reasonable() {
        let max_samples = 240;
        let mut out = vec![0.0_f64; max_samples * BATTERY_SAMPLE_STRIDE];
        let runtime = elv_battery_discharge(
            1000.0, 192.0, 100.0, 1.15, 0.5, 0.9, 1.0, 25.0, 0, out.as_mut_ptr(), max_samples,
        );
        // 9.6 kWh usable / 1 kW load with losses -> roughly 9 to 10.5 hours.
        assert!((8.0 * 3600.0) as i32 <= runtime && runtime <= (11.0 * 3600.0) as i32, "runtime={runtime}");
        let first = &out[0..5];
        assert_close(first[0], 0.0, 1e-9);
        assert_close(first[2], 1.0, 1e-9);
        assert!(first[1] > 180.0);
        let last_valid = out.iter().rposition(|v| *v != 0.0).unwrap() / 5;
        let last = &out[last_valid * 5..last_valid * 5 + 5];
        assert!(last[0] > 0.0);
        assert!(last[2] <= 0.5 + 1e-6);
        // The 50% DoD limit is reached while the AGM pack still sits near its
        // rested 12 V/block plateau, well above the 10.5 V/block cutoff.
        assert!(last[1] > 192.0 * 0.875);
    }

    #[test]
    fn battery_lifepo4_and_load_scaling() {
        let mut heavy = vec![0.0_f64; 200 * BATTERY_SAMPLE_STRIDE];
        let mut light = vec![0.0_f64; 200 * BATTERY_SAMPLE_STRIDE];
        let runtime_heavy = elv_battery_discharge(
            1000.0, 51.2, 100.0, 1.05, 0.8, 0.93, 1.0, 25.0, 1, heavy.as_mut_ptr(), 200,
        );
        let runtime_light = elv_battery_discharge(
            500.0, 51.2, 100.0, 1.05, 0.8, 0.93, 1.0, 25.0, 1, light.as_mut_ptr(), 200,
        );
        assert!(runtime_heavy > 2 * 3600 && runtime_heavy < 5 * 3600, "heavy={runtime_heavy}");
        assert!(runtime_light > runtime_heavy, "lighter load must last longer");
        // 200 samples requested must be filled (the buffer is pre-zeroed and
        // the final sample always has non-zero current).
        let last = &light[(200 - 1) * 5..200 * 5];
        assert!(last[0] > 0.0 && last[4] > 0.0);
    }

    #[test]
    fn battery_handles_bad_loads_and_overload() {
        let mut out = vec![0.0_f64; 32 * BATTERY_SAMPLE_STRIDE];
        assert_eq!(
            elv_battery_discharge(0.0, 51.2, 100.0, 1.05, 0.8, 0.9, 1.0, 25.0, 1, out.as_mut_ptr(), 32),
            -2
        );
        assert_eq!(
            elv_battery_discharge(100.0, -1.0, 100.0, 1.05, 0.8, 0.9, 1.0, 25.0, 1, out.as_mut_ptr(), 32),
            -1
        );
        let runtime = elv_battery_discharge(
            500_000.0, 51.2, 100.0, 1.05, 0.8, 0.9, 1.0, 25.0, 1, out.as_mut_ptr(), 32,
        );
        assert_eq!(runtime, 0);
    }
}
