"""
Servicio de cálculos matemáticos de ingeniería energética.
Funciones puras sin estado que implementan fórmulas verificadas.
"""

def calc_energy(power_w: float, time_hours: float) -> dict:
    """
    Calcula consumo energético según: E_kWh = (P_W × t_h) / 1000
    
    Args:
        power_w: Potencia en vatios (W). Debe ser >= 0.
        time_hours: Tiempo en horas (h). Debe ser >= 0.
    
    Returns:
        dict con 'result' (kWh), 'formula_str' y 'units'
    
    Raises:
        ValueError: Si algún parámetro es negativo
    """
    if power_w < 0:
        raise ValueError("La potencia no puede ser negativa")
    if time_hours < 0:
        raise ValueError("El tiempo no puede ser negativo")
    
    energy_kwh = (power_w * time_hours) / 1000.0
    
    return {
        "result": energy_kwh,
        "formula_str": f"E = (P × t) / 1000 = ({power_w} W × {time_hours} h) / 1000 = {energy_kwh} kWh",
        "units": {"power_w": "W", "time_hours": "h", "energy_kwh": "kWh"}
    }


def calc_cost(energy_kwh: float, tariff_usd_kwh: float) -> dict:
    """
    Calcula costo eléctrico según: Costo = E_kWh × tarifa
    
    Args:
        energy_kwh: Energía consumida en kilovatios-hora (kWh). Debe ser >= 0.
        tariff_usd_kwh: Tarifa eléctrica en USD/kWh. Debe ser > 0.
    
    Returns:
        dict con 'result' (USD), 'formula_str' y 'units'
    
    Raises:
        ValueError: Si los parámetros son inválidos
    """
    if energy_kwh < 0:
        raise ValueError("La energía no puede ser negativa")
    if tariff_usd_kwh <= 0:
        raise ValueError("La tarifa debe ser positiva")
    
    cost_usd = energy_kwh * tariff_usd_kwh
    
    return {
        "result": cost_usd,
        "formula_str": f"C = E × tarifa = {energy_kwh} kWh × ${tariff_usd_kwh}/kWh = ${cost_usd}",
        "units": {"energy_kwh": "kWh", "tariff_usd_kwh": "USD/kWh", "cost_usd": "USD"}
    }


def calc_carbon(energy_kwh: float, emission_factor: float) -> dict:
    """
    Calcula huella de carbono según: CO₂_kg = E_kWh × factor_emisión
    
    Args:
        energy_kwh: Energía consumida en kWh. Debe ser >= 0.
        emission_factor: Factor de emisión en kg CO₂/kWh. Debe ser >= 0.
    
    Returns:
        dict con 'result' (kg CO₂), 'formula_str' y 'units'
    
    Raises:
        ValueError: Si los parámetros son inválidos
    """
    if energy_kwh < 0:
        raise ValueError("La energía no puede ser negativa")
    if emission_factor < 0:
        raise ValueError("El factor de emisión no puede ser negativo")
    
    co2_kg = energy_kwh * emission_factor
    
    return {
        "result": co2_kg,
        "formula_str": f"CO₂ = E × ef = {energy_kwh} kWh × {emission_factor} kg CO₂/kWh = {co2_kg} kg CO₂",
        "units": {"energy_kwh": "kWh", "emission_factor": "kg CO₂/kWh", "co2_kg": "kg CO₂"}
    }


def calc_power_factor(active_power_w: float, apparent_power_va: float) -> dict:
    """
    Calcula factor de potencia según: fp = P_activa / P_aparente
    
    Args:
        active_power_w: Potencia activa en vatios (W). Debe ser >= 0.
        apparent_power_va: Potencia aparente en voltamperios (VA). Debe ser > 0.
    
    Returns:
        dict con 'result' (adimensional ∈ [0, 1]), 'formula_str' y 'units'
    
    Raises:
        ValueError: Si los parámetros son inválidos o fp > 1
    """
    if active_power_w < 0:
        raise ValueError("La potencia activa no puede ser negativa")
    if apparent_power_va <= 0:
        raise ValueError("La potencia aparente debe ser positiva")
    
    power_factor = active_power_w / apparent_power_va
    
    if power_factor > 1.0:
        raise ValueError(f"Factor de potencia {power_factor:.3f} > 1 es físicamente imposible")
    
    return {
        "result": power_factor,
        "formula_str": f"fp = P_activa / P_aparente = {active_power_w} W / {apparent_power_va} VA = {power_factor:.3f}",
        "units": {"active_power_w": "W", "apparent_power_va": "VA", "power_factor": "adimensional [0-1]"}
    }


def calc_load_factor(energy_kwh: float, peak_power_kw: float, hours: float) -> dict:
    """
    Calcula factor de carga según: FC = E_kWh / (P_max_kW × t_h)
    
    El factor de carga representa el uso promedio relativo a la capacidad máxima.
    Para un mismo período de medición, FC ∈ [0, 1] porque:
    - E_kWh es la energía real consumida
    - P_max × t es la energía máxima posible a esa potencia
    
    Args:
        energy_kwh: Energía consumida en kWh. Debe ser >= 0.
        peak_power_kw: Potencia máxima en kilovatios (kW). Debe ser > 0.
        hours: Tiempo en horas (h). Debe ser > 0.
    
    Returns:
        dict con 'result' (adimensional ∈ [0, 1]), 'formula_str' y 'units'
    
    Raises:
        ValueError: Si los parámetros son inválidos o FC > 1 (inconsistencia física)
    """
    if energy_kwh < 0:
        raise ValueError("La energía no puede ser negativa")
    if peak_power_kw <= 0:
        raise ValueError("La potencia máxima debe ser positiva")
    if hours <= 0:
        raise ValueError("El tiempo debe ser positivo")
    
    load_factor = energy_kwh / (peak_power_kw * hours)
    
    # Validación física: FC > 1 indica inconsistencia en los datos de entrada
    # (no se puede consumir más energía de la que permite la potencia máxima)
    if load_factor > 1.0:
        raise ValueError(
            f"Factor de carga {load_factor:.3f} > 1 es físicamente imposible "
            f"para el mismo período. Verifique: energía consumida ({energy_kwh} kWh) "
            f"no puede exceder P_max × t ({peak_power_kw} kW × {hours} h = {peak_power_kw * hours} kWh)"
        )
    
    return {
        "result": load_factor,
        "formula_str": f"FC = E / (P_max × t) = {energy_kwh} kWh / ({peak_power_kw} kW × {hours} h) = {load_factor:.3f}",
        "units": {"energy_kwh": "kWh", "peak_power_kw": "kW", "hours": "h", "load_factor": "adimensional"}
    }


def calc_joule_losses(current_a: float, resistance_ohm: float) -> dict:
    """
    Calcula pérdidas Joule según: P_pérd = I² × R
    
    Args:
        current_a: Corriente eléctrica en amperios (A). Debe ser >= 0.
        resistance_ohm: Resistencia en ohmios (Ω). Debe ser >= 0.
    
    Returns:
        dict con 'result' (W), 'formula_str' y 'units'
    
    Raises:
        ValueError: Si los parámetros son inválidos
    """
    if current_a < 0:
        raise ValueError("La corriente no puede ser negativa")
    if resistance_ohm < 0:
        raise ValueError("La resistencia no puede ser negativa")
    
    losses_w = (current_a ** 2) * resistance_ohm
    
    return {
        "result": losses_w,
        "formula_str": f"P_pérd = I² × R = ({current_a} A)² × {resistance_ohm} Ω = {losses_w} W",
        "units": {"current_a": "A", "resistance_ohm": "Ω", "losses_w": "W"}
    }
