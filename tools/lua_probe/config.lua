-- logic-mcpl Probe: finds out what Logic tells a MIDI device script.
--
-- It only listens. None of its controls has a MIDI message, so nothing can turn them, and whatever arrives
-- from outside is thrown away. All it does is report to its own port what Logic calls it with.
--
-- Apple has published no description of these functions that we know of. The names are the ones used by
-- Melbourne Instruments' script for Logic (MIT): https://github.com/Melbourne-Instruments/roto_control

local NAME = 'logic-mcpl Probe' -- also the name of our MIDI port
local LONGEST = 64              -- how much text we ask Logic for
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

-- `what` is one of Logic's own constants. If this Logic doesn't know it, leave it out and say so.
local function watch(name, constant, what, assignment)
  if what == nil then
    missing[#missing + 1] = constant
    return
  end
  local id = #assignments
  items[id] = { name = name, label = name, controlID = id, inport = NAME, outport = NAME, textFeedback = true }
  assignment.control = name
  assignment[assignment.clockPart and 'globalObj' or 'trackParam'] = what
  assignments[#assignments + 1] = assignment
end

for strip = 1, 8 do
  watch('Strip ' .. strip .. ' volume', 'AUVOLUME', AUVOLUME, { faderBankTrack = strip - 1, paramName = '@t#-@tn' })
  watch('Strip ' .. strip .. ' pan', 'AUPAN', AUPAN, { faderBankTrack = strip - 1, paramName = '@tn' })
  watch('Strip ' .. strip .. ' mute', 'AUMUTE', AUMUTE, { faderBankTrack = strip - 1, paramName = '@tn' })
end
watch('Selected name', 'CS_NAME', CS_NAME, { CSTrack = true, paramName = '@t#-@tn' })
watch('Selected volume', 'AUVOLUME', AUVOLUME, { CSTrack = true })
watch('Selected arm', 'CS_RECRDY', CS_RECRDY, { CSTrack = true })
watch('Selected automation', 'CS_AUTO', CS_AUTO, { CSTrack = true })
watch('Selected send 1', 'AUSEND1', AUSEND1, { CSTrack = true })
watch('Clock bar', 'AGL_CLOCK', ACP_BAR and AGL_CLOCK, { clockPart = ACP_BAR or 0 })
watch('Clock beat', 'AGL_CLOCK', ACP_BEAT and AGL_CLOCK, { clockPart = ACP_BEAT or 0 })
watch('Instrument', 'CS_INSTRUMENT', CS_INSTRUMENT, { CSTrack = true, paramName = '@in' })
watch('Instrument parameters', 'CS_INSTNPARAMS', CS_INSTNPARAMS, { CSTrack = true, paramName = '@iO' })
for i = 0, 127 do
  watch('Instrument parameter ' .. i, 'CS_INSTRUMENTPAR1', CS_INSTRUMENTPAR1, { CSTrack = true, paramOffset = i, paramName = '@tp' })
end
watch('Plug-in', 'CS_CURINSERTPLUGIN', CS_CURINSERTPLUGIN, { CSTrack = true, paramName = '@p#-@pn' })
watch('Plug-in parameters', 'CS_CURINSERTNPARAMS', CS_CURINSERTNPARAMS, { CSTrack = true, paramName = '@pO' })
for i = 0, 15 do
  watch('Plug-in parameter ' .. i, 'CS_PLUGINPAR1', CS_PLUGINPAR1, { CSTrack = true, paramOffset = i, paramName = '@tp' })
end

function controller_info()
  return {
    model = NAME,
    manufacturer = 'logic-mcpl',
    version = 1,
    device_request = { 0xF0, 0x7E, 0x7F, 0x06, 0x01, 0xF7 },
    device_inquiry = { 0xF0, 0x7E, 0x7F, 0x06, 0x02, 0x7D, 0x4C, 0x4D, 0x01, 0x00, 0x00, 0x00, 0x00, 0x01, 0xF7 },
    auto_passthrough = false,
    ignore_notes = true,
    items = items,
    assignments = assignments,
  }
end

function controller_initialize(application, newlyDetected)
  return { midi = report('hello', application, newlyDetected, #assignments .. ' watched', 'missing: ' .. table.concat(missing, ' ')) }
end

function controller_finalize()
  return { midi = report('goodbye') }
end

function controller_midi_in()
  return { midi = {} } -- throw it away
end

local function called(id)
  return items[id] and items[id].name or 'control ' .. tostring(id)
end

function CSLabelSize()
  return LONGEST
end

function CSLabel(id, text, length, row)
  return { midi = report('label', called(id), text, length, row) }
end

function CSLongLabel(id, text, length)
  return { midi = report('long label', called(id), text, length) }
end

function CSFeedback(id, value, low, high, _, centre)
  return { midi = report('value', called(id), value, low, high, centre), ret = LONGEST }
end

function CSFeedbackText(id, text, length)
  return { midi = report('text', called(id), text, length) }
end

function CSLongFeedbackText(id, text, length)
  return { midi = report('long text', called(id), text, length) }
end
