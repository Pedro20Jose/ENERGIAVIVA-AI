"""
Router API para el motor matemático de ingeniería energética
Endpoints: POST /api/calculations/*
"""

from fastapi import APIRouter, HTTPException
from app.services.energy_math import (
    calc_energy,
    calc_cost,
    calc_carbon,
    calc_power_factor,
    calc_load_factor,
    calc_joule_losses
)
from app.models.schemas import (
    EnergyCalculationRequest,
    EnergyCalculationResponse,
    CostCalculationRequest,
    CostCalculationResponse,
    CarbonCalculationRequest,
    CarbonCalculationResponse,
    PowerFactorRequest,
    PowerFactorResponse,
    LoadFactorRequest,
    LoadFactorResponse,
    JouleLossesRequest,
    JouleLossesResponse,
)

router = APIRouter()


@router.post("/energy", response_model=EnergyCalculationResponse)
async def calculate_energy(request: EnergyCalculationRequest) -> EnergyCalculationResponse:
    """
    Calcula consumo energético: E_kWh = (P_W × t_h) / 1000
    
    **Parámetros:**
    - power_w: Potencia en vatios (W). Debe ser > 0.
    - time_hours: Tiempo en horas (h). Debe ser > 0.
    
    **Retorna:**
    - result: Energía consumida en kWh
    - formula_str: Fórmula aplicada con valores sustituidos
    - units: Diccionario de unidades utilizadas
    """
    try:
        result = calc_energy(request.power_w, request.time_hours)
        return EnergyCalculationResponse(**result)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/cost", response_model=CostCalculationResponse)
async def calculate_cost(request: CostCalculationRequest) -> CostCalculationResponse:
    """
    Calcula costo eléctrico: C = E_kWh × tarifa
    
    **Parámetros:**
    - energy_kwh: Energía consumida en kWh. Debe ser >= 0.
    - tariff_usd_kwh: Tarifa eléctrica en USD/kWh. Debe ser > 0.
    
    **Retorna:**
    - result: Costo en USD
    - formula_str: Fórmula aplicada
    - units: Diccionario de unidades
    """
    try:
        result = calc_cost(request.energy_kwh, request.tariff_usd_kwh)
        return CostCalculationResponse(**result)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/carbon", response_model=CarbonCalculationResponse)
async def calculate_carbon(request: CarbonCalculationRequest) -> CarbonCalculationResponse:
    """
    Calcula huella de carbono: CO₂ = E_kWh × factor_emisión
    
    **Parámetros:**
    - energy_kwh: Energía consumida en kWh. Debe ser >= 0.
    - emission_factor: Factor de emisión en kg CO₂/kWh. Debe ser >= 0.
    
    **Retorna:**
    - result: Huella de carbono en kg CO₂
    - formula_str: Fórmula aplicada
    - units: Diccionario de unidades
    """
    try:
        result = calc_carbon(request.energy_kwh, request.emission_factor)
        return CarbonCalculationResponse(**result)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/power-factor", response_model=PowerFactorResponse)
async def calculate_power_factor(request: PowerFactorRequest) -> PowerFactorResponse:
    """
    Calcula factor de potencia: fp = P_activa / P_aparente
    
    **Parámetros:**
    - active_power_w: Potencia activa en W. Debe ser >= 0.
    - apparent_power_va: Potencia aparente en VA. Debe ser > 0.
    
    **Retorna:**
    - result: Factor de potencia (valor entre 0 y 1)
    - formula_str: Fórmula aplicada
    - units: Diccionario de unidades
    
    **Validación:** fp > 1 es físicamente imposible y lanza error
    """
    try:
        result = calc_power_factor(request.active_power_w, request.apparent_power_va)
        return PowerFactorResponse(**result)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/load-factor", response_model=LoadFactorResponse)
async def calculate_load_factor(request: LoadFactorRequest) -> LoadFactorResponse:
    """
    Calcula factor de carga: FC = E_kWh / (P_max_kW × t_h)
    
    **Parámetros:**
    - energy_kwh: Energía consumida en kWh. Debe ser >= 0.
    - peak_power_kw: Potencia máxima en kW. Debe ser > 0.
    - hours: Tiempo en horas. Debe ser > 0.
    
    **Retorna:**
    - result: Factor de carga (adimensional)
    - formula_str: Fórmula aplicada
    - units: Diccionario de unidades
    """
    try:
        result = calc_load_factor(request.energy_kwh, request.peak_power_kw, request.hours)
        return LoadFactorResponse(**result)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/joule-losses", response_model=JouleLossesResponse)
async def calculate_joule_losses(request: JouleLossesRequest) -> JouleLossesResponse:
    """
    Calcula pérdidas Joule en conductores: P_pérd = I² × R
    
    **Parámetros:**
    - current_a: Corriente eléctrica en amperios (A). Debe ser >= 0.
    - resistance_ohm: Resistencia en ohmios (Ω). Debe ser >= 0.
    
    **Retorna:**
    - result: Pérdidas en vatios (W)
    - formula_str: Fórmula aplicada
    - units: Diccionario de unidades
    """
    try:
        result = calc_joule_losses(request.current_a, request.resistance_ohm)
        return JouleLossesResponse(**result)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
