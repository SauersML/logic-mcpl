-- Loads the probe as Logic might, with and without Logic's constants, and calls everything in it with sense and nonsense.
local path = 'tools/lua_probe/config.lua'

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

-- A Logic that knows none of the constants: nothing to watch, no error.
dofile(path)
assert(#controller_info().assignments == 0)
assert(text(controller_initialize('Logic Pro', true)):find('missing: AUVOLUME', 1, true))

for i, constant in ipairs { 'AUVOLUME', 'AUPAN', 'AUMUTE', 'CS_NAME', 'CS_RECRDY', 'CS_AUTO', 'AUSEND1', 'AGL_CLOCK', 'ACP_BAR',
  'ACP_BEAT', 'CS_INSTRUMENT', 'CS_INSTNPARAMS', 'CS_INSTRUMENTPAR1', 'CS_CURINSERTPLUGIN', 'CS_CURINSERTNPARAMS', 'CS_PLUGINPAR1' } do
  _G[constant] = 1000 + i
end
dofile(path)
local info, named = controller_info(), {}
for id, item in pairs(info.items) do
  assert(item.midi == nil and item.midiTouched == nil, item.name .. ' could be moved from outside')
  assert(item.controlID == id and not named[item.name], item.name)
  named[item.name] = true
end
for _, assignment in ipairs(info.assignments) do
  assert(named[assignment.control], assignment.control)
  assert((assignment.trackParam == nil) ~= (assignment.globalObj == nil), assignment.control)
  assert(assignment.keyCmd == nil and assignment.setMode == nil, assignment.control)
end
assert(#info.assignments == 24 + 5 + 2 + 2 + 128 + 2 + 16)

assert(#controller_midi_in({ [0] = 0x90, 0x5F, 0x7F }, 'port').midi == 0, 'something from outside got through')
assert(text(controller_initialize('Logic Pro', false)) == 'hello|Logic Pro|false|179 watched|missing: ')
assert(text(CSLabel(0, '3-Käse | \\ Gesang', 64, 0)) == 'label|Strip 1 volume|3-K\\xC3\\xA4se \\x7C \\x5C Gesang|64|0')
assert(text(CSFeedback(0, 0.5, 0, 1, 1, 0)) == 'value|Strip 1 volume|0.5|0|1|0')
for _, callback in ipairs { CSLabel, CSLongLabel, CSFeedback, CSFeedbackText, CSLongFeedbackText } do
  for _, id in ipairs { -1, 0, 178, 9999 } do
    for _, odd in ipairs { '', '\0\255', ('x'):rep(5000), 7, 0 / 0, {}, false } do text(callback(id, odd, odd, odd, odd, odd, odd)) end
    text(callback(id))
  end
end
text(controller_finalize())
print('lua probe: passed')
