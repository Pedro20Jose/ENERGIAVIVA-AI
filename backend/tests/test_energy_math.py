"""
Pruebas unitarias del motor matemático de ingeniería energética.
Verifica fórmulas, validación de entrada y casos límite.
"""

import pytest
from app.services.energy_math import (
    calc_energy,
    calc_cost,
    calc_carbon,
    calc_power_factor,
    calc_load_factor,
    calc_joule_losses
)


class TestCalcEnergy:
    """Pruebas de calc_energy: E = (P × t) / 1000"""
    
    def test_energy_basic(self):
        """Caso básico: 1500W × 8h = 12 kWh"""
        result = calc_energy(1500, 8)
        assert result["result"] == 12.0
        assert "1500" in result["formula_str"]
        assert "kWh" in result["units"]["energy_kwh"]
    
    def test_energy_one_watt_hour(self):
        """Caso: 1000W × 1h = 1 kWh"""
        result = calc_energy(1000, 1)
        assert result["result"] == 1.0
    
    def test_energy_half_watt_hour(self):
        """Caso: 500W × 24h = 12 kWh"""
        result = calc_energy(500, 24)
        assert result["result"] == 12.0
    
    def test_energy_zero_power(self):
        """Caso válido: equipo apagado (0W × 8h = 0 kWh)"""
        result = calc_energy(0, 8)
        assert result["result"] == 0.0
    
    def test_energy_zero_time(self):
        """Caso válido: sin operación (1500W × 0h = 0 kWh)"""
        result = calc_energy(1500, 0)
        assert result["result"] == 0.0
    
    def test_energy_negative_power(self):
        """Caso inválido: potencia negativa"""
        with pytest.raises(ValueError, match="negativa"):
            calc_energy(-100, 8)
    
    def test_energy_negative_time(self):
        """Caso inválido: tiempo negativo"""
        with pytest.raises(ValueError, match="negativo"):
            calc_energy(1500, -1)
    
    def test_energy_small_values(self):
        """Caso: valores pequeños"""
        result = calc_energy(10, 0.1)
        assert result["result"] == pytest.approx(0.001)
    
    def test_energy_large_values(self):
        """Caso: valores grandes (industrial)"""
        result = calc_energy(1000000, 100)  # 1 MW × 100h
        assert result["result"] == pytest.approx(100000.0)


class TestCalcCost:
    """Pruebas de calc_cost: C = E × tarifa"""
    
    def test_cost_basic(self):
        """Caso: 12 kWh × $0.15/kWh = $1.80"""
        result = calc_cost(12.0, 0.15)
        assert result["result"] == pytest.approx(1.80)
    
    def test_cost_reference(self):
        """Caso de referencia: 10 kWh × $0.15/kWh = $1.50"""
        result = calc_cost(10.0, 0.15)
        assert result["result"] == pytest.approx(1.50)
    
    def test_cost_zero_energy(self):
        """Caso válido: sin consumo (0 kWh × $0.15 = $0)"""
        result = calc_cost(0, 0.15)
        assert result["result"] == 0.0
    
    def test_cost_negative_energy(self):
        """Caso inválido: energía negativa"""
        with pytest.raises(ValueError, match="negativa"):
            calc_cost(-10, 0.15)
    
    def test_cost_negative_tariff(self):
        """Caso inválido: tarifa negativa"""
        with pytest.raises(ValueError, match="positiva"):
            calc_cost(10, -0.15)
    
    def test_cost_zero_tariff(self):
        """Caso inválido: tarifa cero"""
        with pytest.raises(ValueError, match="positiva"):
            calc_cost(10, 0)
    
    def test_cost_expensive_rate(self):
        """Caso: tarifa cara ($1/kWh)"""
        result = calc_cost(100, 1.0)
        assert result["result"] == 100.0


class TestCalcCarbon:
    """Pruebas de calc_carbon: CO₂ = E × ef"""
    
    def test_carbon_basic(self):
        """Caso: 12 kWh × 0.233 kg CO₂/kWh ≈ 2.796 kg CO₂"""
        result = calc_carbon(12.0, 0.233)
        assert result["result"] == pytest.approx(2.796, rel=1e-3)
    
    def test_carbon_zero_energy(self):
        """Caso: sin consumo"""
        result = calc_carbon(0, 0.233)
        assert result["result"] == 0.0
    
    def test_carbon_zero_factor(self):
        """Caso: factor de emisión cero (energía limpia)"""
        result = calc_carbon(100, 0)
        assert result["result"] == 0.0
    
    def test_carbon_negative_energy(self):
        """Caso inválido: energía negativa"""
        with pytest.raises(ValueError, match="negativa"):
            calc_carbon(-10, 0.233)
    
    def test_carbon_negative_factor(self):
        """Caso inválido: factor negativo"""
        with pytest.raises(ValueError, match="negativo"):
            calc_carbon(100, -0.1)


class TestCalcPowerFactor:
    """Pruebas de calc_power_factor: fp = P_activa / P_aparente"""
    
    def test_power_factor_basic(self):
        """Caso: 800W / 1000VA = 0.8"""
        result = calc_power_factor(800, 1000)
        assert result["result"] == pytest.approx(0.8)
    
    def test_power_factor_unity(self):
        """Caso: fp = 1.0 (factor perfecto)"""
        result = calc_power_factor(1000, 1000)
        assert result["result"] == pytest.approx(1.0)
    
    def test_power_factor_zero(self):
        """Caso: fp = 0 (sin potencia activa)"""
        result = calc_power_factor(0, 1000)
        assert result["result"] == pytest.approx(0.0)
    
    def test_power_factor_above_one(self):
        """Caso inválido: fp > 1 (físicamente imposible)"""
        with pytest.raises(ValueError, match="imposible"):
            calc_power_factor(1200, 1000)
    
    def test_power_factor_negative_active(self):
        """Caso inválido: potencia activa negativa"""
        with pytest.raises(ValueError, match="negativa"):
            calc_power_factor(-100, 1000)
    
    def test_power_factor_zero_apparent(self):
        """Caso inválido: potencia aparente cero"""
        with pytest.raises(ValueError, match="positiva"):
            calc_power_factor(800, 0)


class TestCalcLoadFactor:
    """Pruebas de calc_load_factor: FC = E / (P_max × t)"""
    
    def test_load_factor_basic(self):
        """Caso: 240 kWh / (10 kW × 30 h) = 0.8"""
        result = calc_load_factor(240, 10, 30)
        assert result["result"] == pytest.approx(0.8)
    
    def test_load_factor_zero_energy(self):
        """Caso: sin consumo"""
        result = calc_load_factor(0, 10, 24)
        assert result["result"] == pytest.approx(0.0)
    
    def test_load_factor_negative_energy(self):
        """Caso inválido: energía negativa"""
        with pytest.raises(ValueError, match="negativa"):
            calc_load_factor(-100, 10, 24)
    
    def test_load_factor_zero_power(self):
        """Caso inválido: potencia cero"""
        with pytest.raises(ValueError, match="positiva"):
            calc_load_factor(240, 0, 24)
    
    def test_load_factor_zero_time(self):
        """Caso inválido: tiempo cero"""
        with pytest.raises(ValueError, match="positivo"):
            calc_load_factor(240, 10, 0)
    
    def test_load_factor_exceeds_one(self):
        """
        Caso inválido: FC > 1 es físicamente imposible.
        No se puede consumir más energía de la que permite la potencia máxima.
        """
        # 500 kWh consumidos, pero P_max × t = 10 kW × 24 h = 240 kWh máximo
        # Esto implica que los datos de entrada son inconsistentes
        with pytest.raises(ValueError, match="imposible"):
            calc_load_factor(500, 10, 24)
    
    def test_load_factor_unity(self):
        """Caso: FC = 1.0 (operación continua a plena carga)"""
        # 240 kWh consumidos a 10 kW por 24 h = 100% de uso
        result = calc_load_factor(240, 10, 24)
        assert result["result"] == pytest.approx(1.0)
    
    def test_load_factor_realistic_industrial(self):
        """Caso realista: industria con FC ~ 0.6"""
        # Fábrica operando ~14.4 h/día a plena carga equivalente
        result = calc_load_factor(144, 10, 24)
        assert result["result"] == pytest.approx(0.6)


class TestCalcJouleLosses:
    """Pruebas de calc_joule_losses: P_pérd = I² × R"""
    
    def test_joule_basic(self):
        """Caso: (10A)² × 0.5Ω = 50W"""
        result = calc_joule_losses(10, 0.5)
        assert result["result"] == pytest.approx(50.0)
    
    def test_joule_zero_current(self):
        """Caso: sin corriente"""
        result = calc_joule_losses(0, 1)
        assert result["result"] == pytest.approx(0.0)
    
    def test_joule_zero_resistance(self):
        """Caso: sin resistencia (ideal)"""
        result = calc_joule_losses(10, 0)
        assert result["result"] == pytest.approx(0.0)
    
    def test_joule_negative_current(self):
        """Caso inválido: corriente negativa"""
        with pytest.raises(ValueError, match="negativa"):
            calc_joule_losses(-5, 1)
    
    def test_joule_negative_resistance(self):
        """Caso inválido: resistencia negativa"""
        with pytest.raises(ValueError, match="negativa"):
            calc_joule_losses(10, -0.5)
    
    def test_joule_large_current(self):
        """Caso: corriente alta"""
        result = calc_joule_losses(100, 0.1)  # 100A × 0.1Ω
        assert result["result"] == pytest.approx(1000.0)


# ============================================================
# Pruebas de integración entre cálculos
# ============================================================

class TestIntegration:
    """Pruebas que combinan múltiples cálculos"""
    
    def test_energy_to_cost_to_carbon(self):
        """Flujo completo: W → kWh → USD → CO₂"""
        # Motor de 1500W operando 8 horas
        energy = calc_energy(1500, 8)
        assert energy["result"] == 12.0
        
        # Costo a $0.15/kWh
        cost = calc_cost(energy["result"], 0.15)
        assert cost["result"] == pytest.approx(1.80)
        
        # Emisiones (factor 0.233 kg CO₂/kWh típico de grid)
        carbon = calc_carbon(energy["result"], 0.233)
        assert carbon["result"] == pytest.approx(2.796, rel=1e-3)
    
    def test_physical_consistency(self):
        """Verifica consistencia física entre cálculos"""
        # Dos máquinas idénticas
        e1 = calc_energy(500, 24)
        e2 = calc_energy(1000, 12)
        
        # Ambas deben tener el mismo consumo
        assert e1["result"] == pytest.approx(e2["result"])
