"""
anim_gait.py — procedural keyframe animation for the MPFB "game_engine" rig (UE-mannequin bone names).

Idea (METHODS §18.3): never author bone-local rotations by hand. Every pose is described as
*armature-space deltas* ("swing this thigh 20° forward", "twist the chest 5° left") and converted to
pose-bone quaternions with   basis = Rrest⁻¹ · Dparent⁻¹ · Dbone · Rrest
where Rrest is the bone's rest orientation in armature space and D are the accumulated world deltas.
So the same code works for any MakeHuman body (any height/weight) and any bone roll.

Clips: idle, walk (1.0 s), run (0.66 s), punch (fight loop, 1.0 s, METHODS §37), sit (chair), ride (motorbike), chat (gesturing idle),
swim (breaststroke, 1.3 s), tread (treading water, 2.0 s) and jump (airborne pose, 0.6 s). The two water clips are authored with the body
*upright*; the game tips the whole avatar forward about its hips (METHODS §28.4), so "arms overhead" here is
"arms reaching forward" in the water and "thigh forward" is "knees drawn down under the body".
All loops start == end so three.js LoopRepeat is seamless. Root stays static (in-place clips).
"""
import bpy, math
from mathutils import Quaternion, Vector, Matrix

FPS = 30
I = Quaternion()


def bump(p, c, w):
    """periodic gaussian bump on phase p∈[0,1) centred at c with width w"""
    d = (p - c + 0.5) % 1.0 - 0.5
    return math.exp(-(d * d) / (2 * w * w))


class Rig:
    def __init__(self, arm):
        self.arm = arm
        b = arm.data.bones
        self.R = {x.name: x.matrix_local.to_quaternion() for x in b}
        self.head = {x.name: x.head_local.copy() for x in b}
        self.tail = {x.name: x.tail_local.copy() for x in b}
        # which way is the character facing?  toes (ball) are in front of the ankle (foot)
        fy = (self.head["ball_l"] - self.head["foot_l"]).y
        self.F = Vector((0, -1 if fy < 0 else 1, 0))
        self.L = Vector((1 if self.head["upperarm_l"].x > 0 else -1, 0, 0))
        self.U = Vector((0, 0, 1))
        self.ax_fwd = Vector((0, 0, -1)).cross(self.F).normalized()   # +angle swings a hanging limb forward
        self.ax_side = Vector((0, 0, -1)).cross(self.L).normalized()  # +angle swings a hanging LEFT limb outward
        self.tw_sign = 1 if self.L.cross(self.F).z > 0 else -1       # +twist brings the left side forward
        self.order = []
        def walk(bone):
            self.order.append(bone.name)
            for c in bone.children:
                walk(c)
        for r in [x for x in b if x.parent is None]:
            walk(r)
        self.leg = (self.head["thigh_l"] - self.head["calf_l"]).length
        self.shin = (self.head["calf_l"] - self.head["foot_l"]).length
        # arms: rotation that brings the rest (A/T-pose) upper arm to hanging along the body
        self.arm_down = {}
        for s, sx in (("l", 1), ("r", -1)):
            # per bone: the MakeHuman rest pose has the forearm pre-bent ~45° forward, so one
            # shared rotation would throw the hands forward. Each segment gets its own "hang" rotation.
            tgt = Vector((self.L.x * sx * 0.16, self.F.y * 0.04, -1)).normalized()
            for b in ("upperarm", "lowerarm", "hand"):
                n = b + "_" + s
                d = (self.tail[n] - self.head[n]).normalized()
                self.arm_down[n] = d.rotation_difference(tgt)

    # --- elementary armature-space rotations
    def fwd(self, deg):   return Quaternion(self.ax_fwd, math.radians(deg))
    def lean(self, deg):  return Quaternion(self.ax_fwd, -math.radians(deg))      # upward segments: +deg = lean forward
    def twist(self, deg): return Quaternion(self.U, self.tw_sign * math.radians(deg))
    def side(self, deg, s):  # hanging limb outward (abduction) for side s
        return Quaternion(self.ax_side, math.radians(deg) * (1 if s == "l" else -1))
    def roll(self, deg):  # tilt torso toward its left side
        return Quaternion(self.F, math.radians(deg) * (-1 if self.L.cross(self.F).z > 0 else 1))

    def apply(self, D, pelvis_off=Vector()):
        """D: bone -> armature-space delta (absolute). Unlisted bones inherit their parent's delta."""
        pose = self.arm.pose.bones
        eff = {}
        for n in self.order:
            pb = pose[n]
            par = pb.parent.name if pb.parent else None
            Dp = eff[par] if par else I
            Db = D.get(n, Dp)
            eff[n] = Db
            Rr = self.R[n]
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = Rr.inverted() @ Dp.inverted() @ Db @ Rr
            if n == "pelvis":
                pb.location = Rr.inverted() @ pelvis_off
            else:
                pb.location = (0, 0, 0)

    def key(self, frame):
        for n in self.order:
            pb = self.arm.pose.bones[n]
            pb.keyframe_insert("rotation_quaternion", frame=frame, group=n)
            if n == "pelvis":
                pb.keyframe_insert("location", frame=frame, group=n)


# ------------------------------------------------------------------ pose builders
def upper_body(rig, D, lean=0.0, twist=0.0, roll=0.0, head_twist=0.0, head_nod=0.0,
               arm=None, breathe=0.0):
    """spine chain + arms. arm = {'l':(swing, flex, out), 'r':(...)} degrees."""
    S1 = rig.twist(twist * 0.3) @ rig.lean(lean * 0.5) @ rig.roll(roll * 0.4)
    S2 = rig.twist(twist * 0.7) @ rig.lean(lean * 0.8 + breathe) @ rig.roll(roll * 0.7)
    S3 = rig.twist(twist) @ rig.lean(lean + breathe * 1.5) @ rig.roll(roll)
    D["spine_01"], D["spine_02"], D["spine_03"] = S1, S2, S3
    D["neck_01"] = rig.twist(twist * 0.4 + head_twist * 0.4) @ rig.lean(lean * 0.3 + head_nod * 0.4)
    D["head"] = rig.twist(head_twist) @ rig.lean(head_nod - lean * 0.2)
    arm = arm or {}
    for s in ("l", "r"):
        sw, fl, out = arm.get(s, (0.0, 12.0, 0.0))
        D["clavicle_" + s] = S3
        D["upperarm_" + s] = S3 @ rig.side(out, s) @ rig.fwd(sw) @ rig.arm_down["upperarm_" + s]
        D["lowerarm_" + s] = S3 @ rig.side(out, s) @ rig.fwd(sw + fl) @ rig.arm_down["lowerarm_" + s]
        D["hand_" + s] = S3 @ rig.side(out, s) @ rig.fwd(sw + fl * 1.1) @ rig.arm_down["hand_" + s]


def legs(rig, D, s, thigh, knee, foot, out=0.0, P=I):
    D["thigh_" + s] = rig.side(out, s) @ rig.fwd(thigh)
    D["calf_" + s] = rig.side(out, s) @ rig.fwd(thigh - knee)
    D["foot_" + s] = rig.side(out * 0.3, s) @ rig.fwd(foot)
    D["ball_" + s] = D["foot_" + s]


def pose_gait(rig, p, run=False):
    D = {}
    A = 1.45 if run else 1.0
    for s, ph in (("l", p), ("r", (p + 0.5) % 1.0)):
        c = math.cos(2 * math.pi * ph)
        if run:
            thigh = 12 + 34 * c
            knee = 18 + 30 * bump(ph, 0.12, 0.07) + 95 * bump(ph, 0.68, 0.13)
            foot = 10 * bump(ph, 0.0, 0.05) - 28 * bump(ph, 0.5, 0.07) + 6 * bump(ph, 0.85, 0.08)
        else:
            thigh = 5 + 20 * c
            knee = 4 + 14 * bump(ph, 0.12, 0.06) + 58 * bump(ph, 0.71, 0.11)
            foot = 14 * bump(ph, 0.0, 0.05) - 24 * bump(ph, 0.56, 0.06) + 6 * bump(ph, 0.86, 0.07)
        legs(rig, D, s, thigh, knee, foot)
    c = math.cos(2 * math.pi * p)
    sn = math.sin(2 * math.pi * p)
    if run:
        off = rig.U * (0.03 * math.cos(4 * math.pi * (p - 0.12))) - rig.U * 0.05 + rig.L * (0.012 * sn)
    else:
        off = rig.U * (-0.022 * math.cos(4 * math.pi * p)) + rig.L * (0.018 * sn)
    D["pelvis"] = rig.twist(5 * A * c) @ rig.roll(-2.5 * sn)
    arm = {"l": (-(14 if not run else 40) * c + 2, 14 + (8 if not run else 70) + 8 * max(0, c), 4),
           "r": (((14 if not run else 40)) * c + 2, 14 + (8 if not run else 70) + 8 * max(0, -c), 4)}
    upper_body(rig, D, lean=(11 if run else 4), twist=-7 * A * c, roll=2 * sn,
               head_twist=4 * c, head_nod=-2 + 1.5 * math.cos(4 * math.pi * p), arm=arm)
    return D, off


def pose_idle(rig, t, chat=False):
    D = {}
    w = math.sin(2 * math.pi * t / 6.0)            # weight shift every 6 s
    br = math.sin(2 * math.pi * t / 3.75)          # breathing
    legs(rig, D, "l", 1 + 2 * w, 3 + 3 * max(0, -w), 0, out=3)
    legs(rig, D, "r", 1 - 2 * w, 3 + 3 * max(0, w), 0, out=3)
    D["pelvis"] = rig.roll(-1.5 * w)
    off = rig.L * (0.02 * w) - rig.U * 0.008
    if chat:
        g = math.sin(2 * math.pi * t / 2.5)
        g2 = math.sin(2 * math.pi * t / 1.25 + 0.6)
        arm = {"r": (25 + 10 * g, 55 + 15 * g2, 10), "l": (6, 30 + 8 * g, 6)}
        upper_body(rig, D, lean=2, twist=4 * g, roll=1.5 * w, head_twist=10 * math.sin(2 * math.pi * t / 5),
                   head_nod=4 * max(0, g2), arm=arm, breathe=0.8 * br)
    else:
        arm = {"l": (2 + br, 10, 2), "r": (2 + br, 10, 2)}
        upper_body(rig, D, lean=1, roll=1.2 * w, head_twist=14 * math.sin(2 * math.pi * t / 7.5),
                   head_nod=2 * math.sin(2 * math.pi * t / 5), arm=arm, breathe=0.8 * br)
    return D, off


def pose_sit(rig, t, ride=False):
    D = {}
    br = math.sin(2 * math.pi * t / 3.75)
    if ride:
        legs(rig, D, "l", 62, 95, 8, out=14)
        legs(rig, D, "r", 62, 95, 8, out=14)
        drop = rig.leg * (1 - math.cos(math.radians(62))) * 0.85
        arm = {"l": (52, 28, 8), "r": (52, 28, 8)}
        upper_body(rig, D, lean=14, head_nod=-12, arm=arm, breathe=0.5 * br,
                   head_twist=6 * math.sin(2 * math.pi * t / 5))
    else:
        legs(rig, D, "l", 88, 90, 0, out=6)
        legs(rig, D, "r", 88, 90, 0, out=6)
        drop = rig.leg * 0.98
        arm = {"l": (22, 48, 8), "r": (22, 48, 8)}
        upper_body(rig, D, lean=6, head_nod=2, arm=arm, breathe=0.8 * br,
                   head_twist=18 * math.sin(2 * math.pi * t / 8))
    D["pelvis"] = I
    return D, -rig.U * drop


def keyed(p, frames):
    """cosine-eased interpolation of tuples over a looping phase. frames = [(t, (v0, v1, ...)), ...], t ascending
    in [0,1); the last frame wraps round to the first."""
    n = len(frames)
    for i in range(n):
        t0, a = frames[i]
        t1, b = frames[(i + 1) % n]
        if i == n - 1:
            t1 += 1.0
        q = p if p >= t0 else p + 1.0
        if t0 <= q < t1 or i == n - 1:
            u = (q - t0) / (t1 - t0)
            u = 0.5 - 0.5 * math.cos(math.pi * min(1.0, max(0.0, u)))
            return tuple(x + (y - x) * u for x, y in zip(a, b))
    return frames[0][1]


def pose_swim(rig, p):
    """breaststroke: pull (0-0.3) -> insweep (0.3-0.45) -> arms shoot forward while the legs recover and kick
    (0.45-0.75) -> glide. Arm tuple = (swing, flex, out); leg tuple = (thigh, knee, foot, out)."""
    D = {}
    sw, fl, out = keyed(p, [(0.0, (165, 4, 12)), (0.28, (115, 14, 52)), (0.42, (60, 38, 30)),
                            (0.6, (165, 6, 10)), (0.85, (168, 2, 10))])
    th, kn, ft, lo = keyed(p, [(0.0, (0, 4, -38, 8)), (0.38, (4, 20, -30, 12)), (0.6, (38, 112, 18, 26)),
                               (0.74, (-2, 6, -40, 14)), (0.9, (0, 4, -38, 8))])
    for s in ("l", "r"):
        legs(rig, D, s, th, kn, ft, out=lo)
    lift = math.exp(-((p - 0.36) ** 2) / 0.012)            # chest rises to breathe at the end of the pull
    D["pelvis"] = I
    upper_body(rig, D, lean=-6 - 10 * lift, head_nod=-52 - 8 * lift,
               arm={"l": (sw, fl, out), "r": (sw, fl, out)})
    return D, Vector()


def pose_tread(rig, p):
    """treading water: sculling hands at chest height, alternating egg-beater legs."""
    D = {}
    c = math.cos(2 * math.pi * p)
    sn = math.sin(2 * math.pi * p)
    legs(rig, D, "l", 42 + 12 * c, 85 + 30 * sn, 10, out=28)
    legs(rig, D, "r", 42 - 12 * c, 85 - 30 * sn, 10, out=28)
    D["pelvis"] = I
    sc = math.sin(4 * math.pi * p)
    upper_body(rig, D, lean=4, head_nod=-6, head_twist=10 * math.sin(2 * math.pi * p),
               arm={"l": (38, 40, 40 + 14 * sc), "r": (38, 40, 40 - 14 * sc)})
    return D, Vector()


def pose_jump(rig, p):
    """airborne: knees tucked (lead leg higher), arms thrown up and out, slight forward lean; a small loop
    of 0.6 s so a long fall does not freeze. The game blends into it for the time in the air (METHODS §29.2)."""
    D = {}
    w = math.sin(2 * math.pi * p)
    legs(rig, D, "l", 64 + 4 * w, 100 + 6 * w, 14, out=8)
    legs(rig, D, "r", 6 - 4 * w, 48 - 6 * w, -22, out=6)
    D["pelvis"] = rig.twist(-6)
    upper_body(rig, D, lean=8, twist=6, head_nod=-6,
               arm={"l": (58 + 6 * w, 45, 38), "r": (-25 - 6 * w, 35, 30)})
    return D, rig.U * 0.0


def pose_punch(rig, p):
    """fighting loop (METHODS §37), 1.0 s: guard with fists up at the chin, a right jab landing at p = 0.25 and a
    left jab at p = 0.75 (the game hurts its target at those phases), the chest turning into each punch, the
    weight on a staggered stance (left foot forward) bouncing lightly. Arm tuple = (swing, flex, out)."""
    D = {}
    GUARD = (42, 98, 12)                                   # upper arm forward-down, forearm up: fists by the chin
    JAB = (84, 4, 2)                                       # arm straight out at shoulder height
    def arm_at(c):                                         # a ~0.15 s snap out and back, centred on the hit phase
        k = bump(p, c, 0.07)
        return tuple(g + (j - g) * k for g, j in zip(GUARD, JAB)), k
    r, kr = arm_at(0.25)
    l, kl = arm_at(0.75)
    bob = math.cos(4 * math.pi * p)
    legs(rig, D, "l", 16, 22 + 4 * bob, -6, out=6)
    legs(rig, D, "r", -10, 18 + 4 * bob, 8, out=8)
    D["pelvis"] = rig.twist(-8 * kr + 8 * kl + 10)
    upper_body(rig, D, lean=10 + 4 * max(kr, kl), twist=-22 * kr + 22 * kl + 12, head_nod=-6,
               head_twist=-10, arm={"r": r, "l": l})
    off = -rig.U * (0.05 + 0.012 * bob)
    return D, off


def pose_retch(rig, p):
    """retching on all fours after swallowing river water (METHODS §51), 1.8 s loop, one heave at p = 0.42
    (the game spews at that phase). Kneeling: thighs near vertical, shins flat on the ground pointing back,
    insteps down; the spine leans ~72° so the back is near level; arms straight down to the ground, hands a
    little ahead of the shoulders. Before the heave the back hunches up (shoulders rise, head lifts); on the
    heave the head and neck thrust down, the elbows give and the hips rock back."""
    D = {}
    a = bump(p, 0.30, 0.07)                                # wind-up: back hunches, head comes up
    k = bump(p, 0.42, 0.05)                                # the heave
    br = math.sin(4 * math.pi * p)                         # ragged panting in between
    for s in ("l", "r"):
        legs(rig, D, s, 12 - 3 * k, 102, -168, out=9)
    D["pelvis"] = rig.lean(34 - 6 * k + 4 * a)
    lean = 72 - 9 * a + 5 * k + 1.5 * br
    upper_body(rig, D, lean=lean, breathe=-3 * a + 1.2 * br,
               arm={"l": (lean + 14 - 6 * k, 6 + 16 * k, 10), "r": (lean + 14 - 6 * k, 6 + 16 * k, 10)})
    D["neck_01"] = rig.lean(lean + 10 - 14 * a + 16 * k)
    D["head"] = rig.lean(84 - 22 * a + 26 * k)
    hip = rig.head["thigh_l"].z
    drop = hip - (0.08 + rig.leg * math.cos(math.radians(12 - 3 * k)))
    return D, -rig.U * drop + rig.F * (-0.04 * k)


# ---- knocked down (METHODS §57): fall (0.9 s, once), lie (3.0 s loop, on the back), getup (2.0 s, once).
# The pose is built upright from a few parameters (legs, a relative torso curl, arms, head), then the WHOLE body is
# turned by B = lean(bodyLean) about the hip joint (negative = backwards) and dropped / moved back. Rotating every
# armature-space delta by B (D[n] = B·D[n]) tips the skeleton rigidly about the pelvis while the limbs keep their
# own bends — so "lying on the back with one knee up" is just bodyLean −90 plus an ordinary knee bend.
#   lying: hips 0.12 m off the ground, pelvis 0.42 m behind where the feet stood (you fall back, the feet stay);
#   getting up ends standing on the root again: sit up, draw the feet in, push up through a crouch.
def kd_ease(u): return u * u * (3 - 2 * u)
def kd_keyed(u, keys):
    if u <= keys[0][0]: return keys[0][1]
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if u <= t1:
            k = kd_ease((u - t0) / (t1 - t0))
            return tuple(x + (y - x) * k for x, y in zip(a, b))
    return keys[-1][1]
#           bodyLean drop  back   thigh knee foot curl  armSw armFl armOut nod
KD_STAND = (0,       0,    0,     0,    2,   0,   0,    2,    12,   4,     0)
KD_STAG  = (-18,     0.22, 0.0,   40,   75,  -10, 25,   60,   50,   35,    20)
KD_TOPP  = (-70,     0.72, -0.3,  60,   70,  0,   20,   40,   30,   70,    35)
KD_LAND  = (-90,     1.0,  -0.42, 25,   30,  10,  0,    10,   20,   75,    5)
KD_REST  = (-90,     1.0,  -0.42, 15,   22,  10,  0,    8,    25,   72,    2)
KD_SIT   = (-12,     1.0,  -0.3,  120,  125, 10,  10,   -40,  10,   20,    4)
KD_CROU  = (25,      0.5,  -0.05, 70,   125, 15,  0,    40,   30,   10,    -10)
def kd_pose(rig, v, legs_lr=None, arms_lr=None, head_twist=0.0, breathe=0.0):
    bl, drop, back, th, kn, ft, curl, asw, afl, aout, nod = v
    hip = rig.head["thigh_l"].z
    D = {}
    L = legs_lr or {"l": (th, kn, ft), "r": (th, kn, ft)}
    for s in ("l", "r"):
        legs(rig, D, s, *L[s], out=6)
    A = arms_lr or {"l": (asw, afl, aout), "r": (asw, afl, aout)}
    upper_body(rig, D, lean=curl, head_nod=nod, head_twist=head_twist, arm=A, breathe=breathe)
    B = rig.lean(bl)
    for n in list(D.keys()):
        D[n] = B @ D[n]
    D["pelvis"] = B
    return D, -rig.U * (drop * (hip - 0.12)) + rig.F * back
def pose_fall(rig, p):
    v = kd_keyed(p, [(0.0, KD_STAND), (0.28, KD_STAG), (0.62, KD_TOPP), (0.8, KD_LAND), (1.0, KD_REST)])
    if p > 0.8:                                        # the thud: a small bounce of the hips and legs
        b = math.exp(-(p - 0.8) * 25) * math.sin((p - 0.8) * 50)
        v = (v[0] + 3 * b,) + v[1:3] + (v[3] + 8 * b,) + v[4:]
    return kd_pose(rig, v)
def pose_lie(rig, p, t):
    s = 0.5 - 0.5 * math.cos(2 * math.pi * p)          # the left knee comes up and down once a loop
    w = math.sin(2 * math.pi * p * 2)
    return kd_pose(rig, KD_REST, legs_lr={"l": (15 + 40 * s, 22 + 70 * s, 10), "r": (12, 18, 10)},
                   arms_lr={"l": (8, 25, 72), "r": (8 + 22 * s, 25 + 75 * s, 72 - 42 * s)},   # right hand to the ribs and back
                   # (starts = fall's end pose KD_REST, so the crowd's hard switch fall → lie does not pop)
                   head_twist=18 * math.sin(2 * math.pi * p), breathe=1.5 * w)
def pose_getup(rig, p):
    v = kd_keyed(p, [(0.0, KD_REST), (0.32, KD_SIT), (0.4, KD_SIT), (0.7, KD_CROU), (1.0, KD_STAND)])
    return kd_pose(rig, v)

# ---- carjack (METHODS §60): jack (1.2 s, once), the player hauling a seated driver out of a vehicle. Facing the
# seat from beside it: step in on the left foot and reach both hands to the collar (0.3), close the grip (0.42),
# throw the weight back and turn the chest hard to the right with the elbows driving back (0.68: the yank, the game
# throws the driver out here), let go with the arms flung open (0.82), settle back to standing (1.0).
#          lean twist drop  lThigh lKnee rThigh rKnee armSw armFl armOut nod
JK_STAND = (0,   0,    0,    0,     2,    0,     2,    2,    12,   4,     0)
JK_REACH = (24,  -10,  0.06, 28,    36,   -8,    10,   80,   10,   10,    12)
JK_GRAB  = (27,  -12,  0.08, 30,    42,   -8,    12,   70,   42,   6,     14)
JK_YANK  = (-14, 42,   0.10, 12,    26,   -22,   22,   -28,  95,   16,    -6)
JK_THROW = (-6,  58,   0.07, 6,     16,   -16,   16,   -10,  45,   40,    -8)
JK_END   = (3,   12,   0.02, 4,     8,    -4,    8,    4,    20,   8,     0)
def pose_jack(rig, p):
    v = kd_keyed(p, [(0.0, JK_STAND), (0.3, JK_REACH), (0.42, JK_GRAB), (0.68, JK_YANK), (0.82, JK_THROW), (1.0, JK_END)])
    lean, tw, drop, lth, lkn, rth, rkn, asw, afl, aout, nod = v
    D = {}
    legs(rig, D, "l", lth, lkn, 0, out=6)
    legs(rig, D, "r", rth, rkn, 0, out=8)
    D["pelvis"] = rig.twist(tw * 0.35)
    # the right arm leads the yank a little lower and wider than the left
    upper_body(rig, D, lean=lean, twist=tw, head_nod=nod, head_twist=-tw * 0.4,
               arm={"l": (asw, afl, aout), "r": (asw - 6, afl + 6, aout + 6)})
    return D, -rig.U * drop

# ---- riding a cow (METHODS §62): saddle (5.0 s loop). Astride a back ~0.5 m wide with no stirrups: thighs only
# 30° forward and spread 26° round the barrel, shins hanging (knee 45°), hands forward on the hump, a slight forward
# lean; breathing and a slow look around. The hips sit 0.3 m below standing height (the game puts them on the back).
def pose_saddle(rig, t):
    D = {}
    br = math.sin(2 * math.pi * t / 2.5)
    for s_ in ("l", "r"):
        legs(rig, D, s_, 30, 50 + 3 * br, 12, out=18)
        D["calf_" + s_] = rig.side(4, s_) @ rig.fwd(30 - 50 - 3 * br)     # shins hang close to the flanks
        D["foot_" + s_] = D["ball_" + s_] = rig.side(2, s_) @ rig.fwd(12)
    # leaning well forward with the arms reaching down-forward to the hump (§64: the game's arm IK then puts the
    # hands exactly on it; this keeps the elbows and shoulders close to the solved pose so the IK bend is small)
    upper_body(rig, D, lean=26, head_nod=-14, arm={"l": (30, 18, 2), "r": (30, 18, 2)}, breathe=0.6 * br,
               head_twist=14 * math.sin(2 * math.pi * t / 5))
    D["pelvis"] = I
    return D, -rig.U * 0.3

ONCE = {"fall", "getup", "jack"}   # one-shots: keyed with p = f/n so the last frame is the end pose (§57)

CLIPS = {
    "fall": (0.9, lambda r, p, t: pose_fall(r, p)),
    "jack": (1.2, lambda r, p, t: pose_jack(r, p)),
    "saddle": (5.0, lambda r, p, t: pose_saddle(r, t)),
    "lie": (3.0, lambda r, p, t: pose_lie(r, p, t)),
    "getup": (2.0, lambda r, p, t: pose_getup(r, p)),
    "retch": (1.8, lambda r, p, t: pose_retch(r, p)),
    "punch": (1.0, lambda r, p, t: pose_punch(r, p)),
    # name: (seconds, fn(rig, phase01, t_seconds))
    "idle": (7.5, lambda r, p, t: pose_idle(r, t)),
    "walk": (1.0, lambda r, p, t: pose_gait(r, p)),
    "run":  (0.66, lambda r, p, t: pose_gait(r, p, run=True)),
    "sit":  (7.5, lambda r, p, t: pose_sit(r, t)),
    "ride": (5.0, lambda r, p, t: pose_sit(r, t, ride=True)),
    "chat": (5.0, lambda r, p, t: pose_idle(r, t, chat=True)),
    "swim": (1.3, lambda r, p, t: pose_swim(r, p)),
    "tread": (2.0, lambda r, p, t: pose_tread(r, p)),
    "jump": (0.6, lambda r, p, t: pose_jump(r, p)),
}


def build_all(arm, names):
    rig = Rig(arm)
    arm.animation_data_create()
    for name in names:
        secs, fn = CLIPS[name]
        n = max(2, round(secs * FPS))
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        arm.animation_data.action = act
        for f in range(n + 1):
            p = f / n if name in ONCE else (f % n) / n
            D, off = fn(rig, p, p * secs)
            rig.apply(D, off)
            rig.key(f)
        print("ACTION", name, n + 1, "frames")
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0)
    return rig


def render_previews(arm, out_prefix, shots):
    """workbench renders for eyeballing poses: shots = [[clip, phase, 'side'|'front'], ...]"""
    import os
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "TEXTURE"
    sc.render.resolution_x, sc.render.resolution_y = 360, 560
    sc.render.film_transparent = False
    cam_d = bpy.data.cameras.new("pc"); cam_d.type = "ORTHO"; cam_d.ortho_scale = 2.2
    cam = bpy.data.objects.new("pc", cam_d); sc.collection.objects.link(cam); sc.camera = cam
    rig = Rig(arm)
    for clip, phase, view in shots:
        act = bpy.data.actions[clip]
        arm.animation_data.action = act
        n = int(act.frame_range[1])
        sc.frame_set(int(round(phase * n)))
        if view == "side":
            cam.location = rig.L * 6 + Vector((0, 0, 0.9))
        else:
            cam.location = rig.F * 6 + Vector((0, 0, 0.9))
        d = (Vector((0, 0, 0.9)) - cam.location)
        cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = f"{out_prefix}_{clip}_{int(phase*100):02d}_{view}.png"
        bpy.ops.render.render(write_still=True)
    arm.animation_data.action = None
    bpy.data.objects.remove(cam)
