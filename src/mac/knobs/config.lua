-- logic-mcpl Knobs: a device script that Logic Pro runs itself.
--
-- It does no thinking. What Logic calls it with goes out as text, and plain MIDI controllers come in: which byte is
-- which knob stands below and in src/panel.ts, and both must agree.
--
-- Apple has published no description of these functions that we know of. The names are the ones used by
-- Melbourne Instruments' script for Logic (MIT): https://github.com/Melbourne-Instruments/roto_control

local NAME = 'logic-mcpl knobs' -- also the name of our MIDI ports
local LONGEST = 64              -- how much text we ask Logic for
local KNOBS = 256               -- 32 to a MIDI channel, on channels 1 to 8
local SLOTS = 15                -- effects on a channel strip
local CHOOSE = 0xBF             -- channel 16 chooses what the knobs are
local items, assignments, missing = {}, {}, {}

local function escape(c)
  return string.format('\\x%02X', c:byte())
end

-- One line of text as a SysEx message, parts divided by |. All but plain letters become \xNN, so umlauts survive.
local function report(...)
  local parts = { ... }
  for i = 1, select('#', ...) do
    parts[i] = tostring(parts[i]):gsub('[\\|]', escape):gsub('[^ -~]', escape)
  end
  local midi = { 0xF0, 0x7D, 0x4C, 0x4D } -- 7D: not a product, for experiments
  local line = table.concat(parts, '|'):sub(1, 400)
  for i = 1, #line do midi[#midi + 1] = line:byte(i) end
  midi[#midi + 1] = 0xF7
  return midi
end

local function item(name, more)
  if items[name] then return end
  more = more or {}
  more.name, more.label, more.controlID = name, name, #items + 1
  more.inport, more.outport, more.textFeedback = NAME, NAME, true
  items[#items + 1], items[name] = more, more
end

-- `what` is one of Logic's own constants. If this Logic doesn't know it, leave it out and say so.
local function assign(name, constant, what, more)
  if what == nil then
    if not missing[constant] then missing[#missing + 1], missing[constant] = constant, true end
    return
  end
  more.control = name
  more[more.CSTrack and 'trackParam' or more.kind] = what
  more.kind = nil
  assignments[#assignments + 1] = more
end

for i = 0, KNOBS - 1 do
  local channel, at = 0xB0 + math.floor(i / 32), i % 32
  item('knob ' .. i, {
    objectType = 'Knob', selfFeedback = true,
    midi = { channel, at, MIDI_MSB, channel, 0x20 + at, MIDI_LSB }, -- 14 bits
    midiTouched = { channel, 0x40 + at, MIDI_LSB },                  -- a finger on it: 127 down, 0 off
  })
end
item('look at the strip', { objectType = 'Button', midi = { CHOOSE, 1, 1 } })
item('look at the instrument', { objectType = 'Button', midi = { CHOOSE, 2, 1 } })
item('look at the effect', { objectType = 'Button', midi = { CHOOSE, 3, 1 } })
item('look at nothing', { objectType = 'Button', midi = { CHOOSE, 4, 1 } })
item('slot', { midi = { CHOOSE, 5, MIDI_LSB } })       -- 0 is the first effect
item('automation', { midi = { CHOOSE, 6, MIDI_LSB } }) -- 0 off, 1 read, 2 touch, 3 latch; we never send 4, write
for _, name in ipairs { 'track', 'instrument', 'effect', 'count' } do item(name) end
for i = 0, SLOTS - 1 do item('slot ' .. i) end

-- In every mode: which track all of this is about.
local function whose()
  assign('track', 'CS_NAME', CS_NAME, { CSTrack = true, paramName = '@t#-@tn' })
end

assignments[1] = { zone = NAME }
assignments[2] = { control = 'look at the strip', setMode = 'mcpl strip' }
assignments[3] = { control = 'look at the instrument', setMode = 'mcpl instrument' }
assignments[4] = { control = 'look at the effect', setMode = 'mcpl effect' }
assignments[5] = { control = 'look at nothing', setMode = 'mcpl nothing' }
assign('slot', 'ACS_PLUGINSLOT', ACS_PLUGINSLOT, { kind = 'CSGroupObj', valueMode = kAssignDirect, paramName = '@pn' })

-- The first one is where Logic begins. Nothing to watch costs the person nothing.
assignments[#assignments + 1] = { mode = 'mcpl nothing' }

assignments[#assignments + 1] = { mode = 'mcpl strip' }
whose()
assign('automation', 'CS_AUTO', CS_AUTO, { CSTrack = true, valueMode = kAssignDirect })
assign('instrument', 'CS_INSTRUMENT', CS_INSTRUMENT, { CSTrack = true, paramName = '@in' })
for i = 0, SLOTS - 1 do
  assign('slot ' .. i, 'CS_INSERT1PLUGIN', CS_INSERT1PLUGIN, { CSTrack = true, paramOffset = i, paramName = '@tp' })
end

assignments[#assignments + 1] = { mode = 'mcpl instrument' }
whose()
assign('instrument', 'CS_INSTRUMENT', CS_INSTRUMENT, { CSTrack = true, paramName = '@in' })
assign('count', 'CS_INSTNPARAMS', CS_INSTNPARAMS, { CSTrack = true, paramName = '@iO' })
for i = 0, KNOBS - 1 do
  assign('knob ' .. i, 'CS_INSTRUMENTPAR1', CS_INSTRUMENTPAR1, { CSTrack = true, paramOffset = i, paramName = '@tp' })
end

assignments[#assignments + 1] = { mode = 'mcpl effect' }
whose()
assign('effect', 'CS_CURINSERTPLUGIN', CS_CURINSERTPLUGIN, { CSTrack = true, paramName = '@p#-@pn' })
assign('count', 'CS_CURINSERTNPARAMS', CS_CURINSERTNPARAMS, { CSTrack = true, paramName = '@pO' })
for i = 0, KNOBS - 1 do
  assign('knob ' .. i, 'CS_PLUGINPAR1', CS_PLUGINPAR1, { CSTrack = true, paramOffset = i, paramName = '@tp' })
end

function controller_info()
  local list = {}
  for i, one in ipairs(items) do list[i] = one end
  return {
    model = 'Knobs',
    manufacturer = 'logic-mcpl',
    version = 1,
    -- What Logic asks a new device, and our answer (OURS in helper.py). Whether that spares the person adding it by hand, nobody has seen.
    device_request = { 0xF0, 0x7E, 0x7F, 0x06, 0x01, 0xF7 },
    device_inquiry = { 0xF0, 0x7E, 0x7F, 0x06, 0x02, 0x7D, 0x4C, 0x4D, 0x02, 0x00, 0x00, 0x00, 0x00, 0x01, 0xF7 },
    auto_passthrough = false,
    ignore_notes = true,
    supports_feedback = true,
    items = list,
    assignments = assignments,
  }
end

function controller_initialize(application)
  return { midi = report('hello', 1, application, table.concat(missing, ' ')) }
end

function controller_finalize()
  return { midi = report('bye') }
end

local function called(id)
  return items[id] and items[id].name or 'control ' .. tostring(id)
end

function CSLabelSize()
  return LONGEST
end

function CSLabel(id, text)
  return { midi = report('name', called(id), text) }
end

function CSLongLabel(id, text)
  return CSLabel(id, text)
end

function CSFeedback(id, value, low, high)
  return { midi = report('value', called(id), value, low, high), ret = LONGEST }
end

function CSFeedbackText(id, text)
  return { midi = report('text', called(id), text) }
end

function CSLongFeedbackText(id, text)
  return CSFeedbackText(id, text)
end
