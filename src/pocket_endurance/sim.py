"""
Pocket Endurance - simulador de las 12 Horas de Sebring (prototipo de equilibrio).

Simula la carrera vuelta a vuelta para 55 coches (11 GTP, 12 LMP2, 13 GTD PRO, 19 GTD)
con los valores del documento de diseño: presets, niveles de piloto, clima, coches de
seguridad, averías y los avisos con su opción A (arriesgada) y B (segura, por defecto).

Uso:
    uv run pe-sim                  # una carrera con resumen
    uv run pe-sim --runs 300       # Monte Carlo de equilibrio
    uv run pe-sim --seed 7         # carrera reproducible
    uv run pe-sim --opciones 150   # efecto de cada opción arriesgada
"""
import argparse
import random
import statistics
from collections import Counter, defaultdict

RACE_SECONDS = 12 * 3600
NIGHT_FROM = 9.3 * 3600          # salida 10:10 -> anochece hacia las 19:30
LAST_HOUR = 11 * 3600

# --- Clases (tiempo base de vuelta en carrera, vueltas por depósito, coches) ---
CLASSES = {
    "GTP":     {"base": 108.5, "tank": 28, "cars": 11, "prize_mult": 2.5},
    "LMP2":    {"base": 111.5, "tank": 30, "cars": 12, "prize_mult": 1.5},
    "GTD PRO": {"base": 121.5, "tank": 26, "cars": 13, "prize_mult": 1.5},
    "GTD":     {"base": 122.0, "tank": 26, "cars": 19, "prize_mult": 1.0},
}

# --- Pilotos: multiplicador de ritmo, probabilidad de error por vuelta, coste ---
RATINGS = {
    "Platinum": {"pace": 0.992, "err": 0.0008, "cost": 15000},
    "Gold":     {"pace": 0.996, "err": 0.0012, "cost": 9000},
    "Silver":   {"pace": 1.000, "err": 0.0020, "cost": 5000},
    "Bronze":   {"pace": 1.015, "err": 0.0040, "cost": -3000},  # aporta patrocinio
}

# --- Presets de setup (tabla del documento) ---
PRESETS = {
    "Velocidad":   {"pace": 0.995, "tyre": 1.3, "fuel": 1.08, "fail": 2.0},
    "Equilibrado": {"pace": 1.000, "tyre": 1.0, "fuel": 1.0, "fail": 1.0},
    "Resistencia": {"pace": 1.003, "tyre": 0.8, "fuel": 0.9, "fail": 0.4},
}

TYRE_LIFE = 45            # vueltas de un juego de secos con preset Equilibrado
TYRE_DEG = 0.0006         # pérdida de ritmo por vuelta de uso
FAIL_PER_LAP = 0.0002    # avería terminal por vuelta (Equilibrado)
PIT_LANE = 65.0           # segundos perdidos por pasar por boxes en verde
PIT_FUEL, PIT_TYRES, PIT_DRIVER = 30.0, 15.0, 5.0
CAUTION_RATE_H = 0.7      # coches de seguridad por hora
CAUTION_PACE = 1.7
CAUTION_PIT_FACTOR = 0.35 # parar con bandera amarilla cuesta mucho menos

PRIZES_GTD = [(1, 150000, 250), (2, 110000, 220), (3, 85000, 200)]


class Weather:
    def __init__(self, rng):
        self.rain = []      # (inicio, fin)
        self.warnings = []  # (hora del aviso, llueve de verdad)
        if rng.random() < 0.35:
            start = rng.uniform(4, 9) * 3600
            end = start + rng.uniform(30, 90) * 60
            self.rain.append((start, end))
            self.warnings.append((start - 240, True))
        if rng.random() < 0.2:  # falsa alarma
            self.warnings.append((rng.uniform(3, 10) * 3600, False))
        self.cautions = []
        t = rng.expovariate(CAUTION_RATE_H / 3600)
        while t < RACE_SECONDS:
            dur = rng.uniform(8, 15) * 60
            self.cautions.append((t, t + dur))
            t += dur + rng.expovariate(CAUTION_RATE_H / 3600)

    def raining(self, t):
        return any(a <= t < b for a, b in self.rain)

    def caution(self, t):
        return any(a <= t < b for a, b in self.cautions)


class Car:
    def __init__(self, num, cls, lineup, preset, quality, player=False, policy="safe"):
        self.num, self.cls, self.lineup, self.preset = num, cls, lineup, preset
        self.quality = quality       # +-% de nivel del equipo
        self.player, self.policy = player, policy
        self.laps, self.time, self.dnf = 0, 0.0, None
        self.prompts = Counter()
        self.stops = 0
        self.incidents = 0


def make_lineup(cls, rng):
    if cls == "GTD PRO":
        return [rng.choice(["Platinum", "Gold"]) for _ in range(3)]
    if cls == "GTP":
        return [rng.choice(["Platinum", "Platinum", "Gold"]) for _ in range(3)]
    if cls == "LMP2":
        return ["Bronze"] + [rng.choice(["Platinum", "Gold", "Silver"]) for _ in range(2)]
    # GTD: al menos un Bronze, como máximo un Platinum
    other = [rng.choice(["Platinum", "Gold", "Silver"]), rng.choice(["Gold", "Silver"])]
    return ["Bronze"] + other


def build_grid(rng, player_preset, policy, player_lineup):
    cars, num = [], 1
    for cls, c in CLASSES.items():
        for i in range(int(c["cars"])):
            if cls == "GTD" and i == 0:
                cars.append(Car(num, cls, player_lineup, player_preset,
                                quality=0.0, player=True, policy=policy))
            else:
                cars.append(Car(num, cls, make_lineup(cls, rng),
                                rng.choice(list(PRESETS)), rng.gauss(0, 0.004)))
            num += 1
    return cars


def driver_for(car, stint):
    # Cambio de piloto cada dos tramos (~100 min): nadie pasa de 4 h seguidas y el
    # Bronze acumula más de las 3 h mínimas.
    return car.lineup[(stint // 2) % len(car.lineup)]


def run_car(car, wx, rng):
    c, p = CLASSES[car.cls], PRESETS[car.preset]
    aggressive = car.player and car.policy != "safe"
    only = car.policy if car.player and car.policy not in ("safe", "aggressive") else None
    A = lambda k: aggressive and (only is None or only == k)
    tank = int(c["tank"] / p["fuel"])
    life = TYRE_LIFE / p["tyre"]
    fuel_laps, tyre_laps, stint = 0, 0, 0
    wets, damage = False, False
    hold_wets = -1
    warned = set()
    last_caution_seen = None

    while car.time < RACE_SECONDS:
        t = car.time
        drv = RATINGS[driver_for(car, stint)]
        rain, yellow, night = wx.raining(t), wx.caution(t), t >= NIGHT_FROM

        # --- Avisos del jugador antes de la vuelta ---
        if car.player:
            for wt, real in wx.warnings:
                if wt <= t and wt not in warned:
                    warned.add(wt)
                    car.prompts["Lluvia en 10 min"] += 1
                    if A("lluvia") and not wets:
                        car.time += pit(car, yellow, tyres=True)
                        wets, tyre_laps, fuel_laps = True, 0, 0
                        stint += 1
                        hold_wets = t + 15 * 60  # se queda con lluvias al menos 15 min
            if yellow:
                cid = next(a for a, b in wx.cautions if a <= t < b)
                if cid != last_caution_seen:
                    last_caution_seen = cid
                    car.prompts["Coche de seguridad"] += 1
                    # Opción A: quedarse fuera. 50 % de ganar posiciones en la relanzada.
                    if A("amarilla") and fuel_laps >= tank * 0.5 and rng.random() < 0.5:
                        car.time -= 70
            if rng.random() < 0.012:
                car.prompts["Tráfico"] += 1
                if A("trafico"):
                    car.time -= 0.6
                    if rng.random() < 0.015:
                        damage = True
                        car.incidents += 1
                else:
                    car.time += 0.5

        # --- Tiempo de vuelta ---
        lap = c["base"] * drv["pace"] * p["pace"] * (1 + car.quality)
        lap *= 1 + TYRE_DEG * tyre_laps * p["tyre"]
        if tyre_laps > life:
            lap *= 1.03
        if rain and not wets:
            lap *= 1.25
        if wets and not rain:
            lap *= 1.03
        if night:
            lap *= 1.005
        if damage:
            lap *= 1.01
        if A("ultima") and t >= LAST_HOUR:
            lap *= 0.997
        if yellow:
            lap = c["base"] * CAUTION_PACE
        lap *= rng.gauss(1, 0.003)

        # --- Errores y averías ---
        err = drv["err"] * (4 if rain and not wets else 1) * (1.3 if night else 1)
        if A("ultima") and t >= LAST_HOUR:
            err *= 4
        if not yellow and rng.random() < err:
            lap += rng.uniform(8, 20)
            car.incidents += 1
            if rng.random() < 0.1:
                damage = True
                if car.player:
                    car.prompts["Daño"] += 1
        if car.preset == "Velocidad" and rng.random() < 0.0005:
            damage = True  # baches de Sebring y suspensión
        if tyre_laps > life and rng.random() < 0.01:
            lap += 90  # pinchazo
            tyre_laps = 0
        if rng.random() < FAIL_PER_LAP * p["fail"]:
            car.dnf = t
            return

        car.time += lap
        car.laps += 1
        fuel_laps += 1
        tyre_laps += 1

        # --- Decisión de parar ---
        need_change_tyres = (rain and not wets) or (wets and not rain and car.time > hold_wets)
        limit = tank + (1 if A("combustible") else 0)
        stop = fuel_laps >= limit or need_change_tyres
        if car.player and fuel_laps == tank - 1:
            car.prompts["Combustible para 1 vuelta"] += 1
        if A("combustible") and fuel_laps == tank + 1 and rng.random() < 0.05:
            car.time += 120  # sin gasolina, vuelve despacio
        # Bandera amarilla: la opción segura es parar si ya gastó la mitad del depósito
        if wx.caution(car.time) and fuel_laps >= tank * (2 if A("amarilla") else 0.5):
            stop = True
        if stop:
            change = need_change_tyres or tyre_laps + tank > life or damage
            car.time += pit(car, wx.caution(car.time), tyres=change, driver=(stint % 2 == 1),
                            repair=damage)
            if change:
                tyre_laps = 0
                wets = rain
            damage = False
            fuel_laps = 0
            stint += 1
            if car.player and tyre_laps > life * 0.9:
                car.prompts["Neumáticos al límite"] += 1
            if car.player and stint % 2 == 0:
                car.prompts["Piloto cansado"] += 1
    if car.player:
        car.prompts["Última hora"] += 1


def pit(car, yellow, tyres=False, driver=False, repair=False):
    car.stops += 1
    t = PIT_LANE * (CAUTION_PIT_FACTOR if yellow else 1) + PIT_FUEL
    t += PIT_TYRES if tyres else 0
    t += PIT_DRIVER if driver else 0
    t += 90 if repair else 0
    return t


def race(seed, player_preset="Equilibrado", policy="safe",
         player_lineup=("Gold", "Silver", "Bronze")):
    rng = random.Random(seed)
    wx = Weather(rng)
    cars = build_grid(rng, player_preset, policy, list(player_lineup))
    for car in cars:
        run_car(car, wx, rng)
    results = {}
    for cls in CLASSES:
        field = [c for c in cars if c.cls == cls]
        field.sort(key=lambda c: (c.dnf is None, c.laps, -c.time), reverse=True)
        results[cls] = field
    return wx, cars, results


def class_pos(results, car):
    return results[car.cls].index(car) + 1


def prize(pos, dnf, cls="GTD"):
    if dnf is not None:
        return 0, 0
    for p, money, pts in PRIZES_GTD:
        if pos == p:
            return int(money * CLASSES[cls]["prize_mult"]), pts
    if pos <= 6:
        return int(60000 * CLASSES[cls]["prize_mult"]), 80
    if pos <= 10:
        return int(45000 * CLASSES[cls]["prize_mult"]), 80
    return int(20000 * CLASSES[cls]["prize_mult"]), 30


def entry_cost(lineup, transport=12000, kit=10000):
    return 20000 + sum(RATINGS[r]["cost"] for r in lineup) + transport + kit


def fmt(sec):
    h, r = divmod(int(sec), 3600)
    m, s = divmod(r, 60)
    return f"{h}:{m:02d}:{s:02d}"


def single(seed):
    wx, _cars, results = race(seed)
    print(f"Carrera semilla {seed}: {len(wx.cautions)} coches de seguridad, "
          f"lluvia: {'sí' if wx.rain else 'no'}")
    for cls, field in results.items():
        w = field[0]
        print(f"\n{cls}: ganador #{w.num} ({w.preset}) {w.laps} vueltas, {w.stops} paradas")
        for car in field:
            if car.player:
                state = "ABANDONO" if car.dnf else f"{car.laps} vueltas"
                print(f"  JUGADOR #{car.num}: P{class_pos(results, car)} de {len(field)}, "
                      f"{state}, {car.stops} paradas, avisos: {sum(car.prompts.values())}")
                for k, v in car.prompts.most_common():
                    print(f"    - {k}: {v}")


def monte_carlo(runs):
    print(f"Monte Carlo: {runs} carreras por configuración\n")
    cautions, rain, dnf_all, laps_win = [], 0, [], defaultdict(list)
    ai_preset_pos = defaultdict(list)

    for s in range(runs):
        wx, cars, results = race(s)
        cautions.append(len(wx.cautions))
        rain += bool(wx.rain)
        dnf_all.append(sum(c.dnf is not None for c in cars))
        for cls, field in results.items():
            laps_win[cls].append(field[0].laps)
        for c in results["GTD"]:
            if not c.player:
                ai_preset_pos[c.preset].append(class_pos(results, c))
    print(f"Coches de seguridad por carrera: media {statistics.mean(cautions):.1f} "
          f"(min {min(cautions)}, max {max(cautions)})")
    print(f"Carreras con lluvia: {100 * rain / runs:.0f} %")
    print(f"Abandonos por carrera: media {statistics.mean(dnf_all):.1f} de 55")
    for cls, v in laps_win.items():
        print(f"Vueltas del ganador {cls}: media {statistics.mean(v):.0f}")
    print("\nPosición media en GTD de la IA según preset (19 coches):")
    for k, v in ai_preset_pos.items():
        print(f"  {k:12s} {statistics.mean(v):5.1f}   victorias {100 * v.count(1) / len(v):4.1f} %")

    print("\nJugador en GTD (Gold + Silver + Bronze):")
    print(f"{'preset':12s} {'política':10s} {'pos media':>9s} {'podio':>6s} {'top10':>6s} "
          f"{'aband.':>6s} {'avisos':>6s} {'beneficio medio':>16s}")
    cost = entry_cost(["Gold", "Silver", "Bronze"])
    for preset in PRESETS:
        for policy in ("safe", "aggressive"):
            pos, pods, top10, dnfs, prompts, profit = [], 0, 0, 0, [], []
            for s in range(runs):
                wx, cars, results = race(s, preset, policy)
                me = next(c for c in cars if c.player)
                p = class_pos(results, me)
                pos.append(p)
                pods += p <= 3 and me.dnf is None
                top10 += p <= 10 and me.dnf is None
                dnfs += me.dnf is not None
                prompts.append(sum(me.prompts.values()))
                money, _ = prize(p, me.dnf)
                profit.append(money - cost)
            name = "segura" if policy == "safe" else "agresiva"
            print(f"{preset:12s} {name:10s} {statistics.mean(pos):9.1f} {100*pods/runs:5.0f}% "
                  f"{100*top10/runs:5.0f}% {100*dnfs/runs:5.0f}% {statistics.mean(prompts):6.1f} "
                  f"{statistics.mean(profit):+15,.0f} cr")
    print(f"\nCoste de la inscripción del jugador: {cost:,} cr (dinero inicial 150.000 cr)")


def options(runs):
    """Mide cada opción arriesgada por separado (preset Equilibrado)."""
    print(f"Efecto de cada opción A por separado ({runs} carreras, preset Equilibrado)\n")
    for pol in ["safe", "aggressive", "lluvia", "trafico", "amarilla", "ultima", "combustible"]:
        pos = []
        for s in range(runs):
            _wx, cars, res = race(s, "Equilibrado", pol)
            me = next(c for c in cars if c.player)
            pos.append(class_pos(res, me))
        name = {"safe": "todo seguro (B)", "aggressive": "todo arriesgado (A)"}.get(pol, pol)
        print(f"  {name:20s} pos media {statistics.mean(pos):5.2f}   podio {100 * sum(p <= 3 for p in pos) / runs:4.0f} %")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=0)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--opciones", type=int, default=0, help="medir cada opción A por separado")
    a = ap.parse_args()
    if a.opciones:
        options(a.opciones)
    elif a.runs:
        monte_carlo(a.runs)
    else:
        single(a.seed)


if __name__ == "__main__":
    main()
