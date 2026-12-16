-- Loads our script for the knobs as Logic might, with and without Logic's constants, and calls everything in it with sense and nonsense.
local path = 'src/mac/knobs/config.lua'
MIDI_MSB, MIDI_LSB = 'coarse', 'fine'

local function text(answer)
  local midi = answer.midi
  assert(midi[1] == 0xF0 and midi[#midi] == 0xF7, 'not one SysEx message')
  local letters = {}
  for i = 2, #midi - 1 do
    assert(midi[i] >= 0 and midi[i] < 0x80, 'byte ' .. i .. ' is ' .. midi[i])
    if i > 4 then letters[#letters + 1] = string.char(midi[i]) end
  end
  return table.concat(letters)
end

local CONSTANTS = { 'CS_NAME', 'CS_AUTO', 'CS_INSTRUMENT', 'CS_INSERT1PLUGIN', 'CS_INSTNPARAMS', 'CS_INSTRUMENTPAR1', 'CS_CURINSERTPLUGIN',
  'CS_CURINSERTNPARAMS', 'CS_PLUGINPAR1', 'ACS_PLUGINSLOT' }

-- A Logic that knows none of the constants: only the modes, no error, and it says each missing name once.
dofile(path)
for _, row in ipairs(controller_info().assignments) do assert(row.zone or row.mode or row.setMode) end
local said = text(controller_initialize('Logic Pro', true))
for _, constant in ipairs(CONSTANTS) do
  local _, times = said:gsub('%f[%w_]' .. constant .. '%f[^%w_]', '')
  assert(times == 1, constant .. ' was said ' .. times .. ' times: ' .. said)
end

for i, constant in ipairs(CONSTANTS) do _G[constant] = 1000 + i end
kAssignDirect = 'direct'
dofile(path)
local info, named, bytes = controller_info(), {}, {}
local function own(status, control, name)
  local key = status .. ' ' .. control
  assert(not bytes[key], name .. ' and ' .. tostring(bytes[key]) .. ' have the same bytes')
  bytes[key] = name
end
for id, item in ipairs(info.items) do
  assert(item.controlID == id and not named[item.name], item.name)
  assert(item.inport == 'logic-mcpl knobs' and item.outport == item.inport, item.name)
  named[item.name] = item
  local midi = item.midi or {}
  for at = 1, #midi, 3 do own(midi[at], midi[at + 1], item.name) end
  if item.midiTouched then own(item.midiTouched[1], item.midiTouched[2], item.name) end
end

-- As src/panel.ts says it.
for i, want in pairs { [0] = { 0xB0, 0, 32, 64 }, [31] = { 0xB0, 31, 63, 95 }, [32] = { 0xB1, 0, 32, 64 }, [255] = { 0xB7, 31, 63, 95 } } do
  local item = named['knob ' .. i]
  local midi, touched = item.midi, item.midiTouched
  assert(midi[1] == want[1] and midi[2] == want[2] and midi[3] == MIDI_MSB, item.name)
  assert(midi[4] == want[1] and midi[5] == want[3] and midi[6] == MIDI_LSB, item.name)
  assert(touched[1] == want[1] and touched[2] == want[4] and touched[3] == MIDI_LSB, item.name)
end
for name, control in pairs { ['look at the strip'] = 1, ['look at the instrument'] = 2, ['look at the effect'] = 3, ['look at nothing'] = 4, slot = 5, automation = 6 } do
  assert(named[name].midi[1] == 0xBF and named[name].midi[2] == control, name)
end
for _, name in ipairs { 'track', 'instrument', 'effect', 'count', 'slot 0', 'slot 14' } do
  assert(named[name].midi == nil and named[name].midiTouched == nil, name .. ' could be moved from outside')
end

local modes, now, rows = {}, nil, {}
for _, row in ipairs(info.assignments) do
  assert(row.keyCmd == nil, 'a key command')
  if row.mode then
    assert(not modes[row.mode], row.mode)
    modes[row.mode], now, rows[row.mode] = true, row.mode, 0
  elseif row.control then
    assert(named[row.control], row.control)
    if now then
      assert(row.trackParam and row.CSTrack and not row.faderBankTrack, row.control) -- never the banks, which our Mackie Control moves too
      rows[now] = rows[now] + 1
    end
  end
end
for _, row in ipairs(info.assignments) do assert(row.setMode == nil or modes[row.setMode], row.setMode) end
assert(rows['mcpl nothing'] == 0 and rows['mcpl strip'] == 18 and rows['mcpl instrument'] == 259 and rows['mcpl effect'] == 259)

assert(text(controller_initialize('Logic Pro', false)) == 'hello|1|Logic Pro|')
local first = named['knob 0'].controlID
assert(text(CSLabel(first, 'Käse | \\ Cutoff', 64, 0)) == 'name|knob 0|K\\xC3\\xA4se \\x7C \\x5C Cutoff')
assert(text(CSFeedback(first, 0.5, 0, 1, 1, 0)) == 'value|knob 0|0.5|0|1')
assert(CSFeedback(first, 0.5, 0, 1).ret == 64 and CSLabelSize(first) == 64)
assert(text(CSFeedbackText(first, '1200 Hz', 7)) == 'text|knob 0|1200 Hz')
for _, callback in ipairs { CSLabel, CSLongLabel, CSFeedback, CSFeedbackText, CSLongFeedbackText } do
  for _, id in ipairs { -1, 0, 1, #info.items, 9999 } do
    for _, odd in ipairs { '', '\0\255', ('x'):rep(5000), 7, 0 / 0, {}, false } do text(callback(id, odd, odd, odd, odd, odd, odd)) end
    text(callback(id))
  end
end
assert(text(controller_finalize()) == 'bye')
print('knobs script: passed')
