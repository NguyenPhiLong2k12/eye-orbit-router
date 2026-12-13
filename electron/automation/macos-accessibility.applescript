on run argv
	set taskFile to POSIX file (item 1 of argv)
	set taskText to read taskFile as «class utf8»
	set promptText to do shell script "/usr/bin/python3 -c " & quoted form of "import json,sys; print(json.loads(sys.argv[1])['prompt'])" & " " & quoted form of taskText
	set appName to do shell script "/usr/bin/python3 -c " & quoted form of "import json,sys; print('ChatGPT' if json.loads(sys.argv[1]).get('provider')=='chatgpt' else 'Antigravity')" & " " & quoted form of taskText
	tell application "System Events"
		repeat 60 times
			if exists process appName then exit repeat
			delay 0.25
		end repeat
		if not (exists process appName) then error appName & " is not running with an open window."
		tell process appName
			if (count of windows) is 0 then error appName & " has no open window."
			set targetWindow to window 1
			set allElements to entire contents of targetWindow
			if appName is "ChatGPT" then
				set codexButton to missing value
				repeat with elementRef in allElements
					try
						if role of elementRef is "AXButton" then
							set elementName to name of elementRef as text
						if elementName is "Codex" then
							set codexButton to elementRef
							exit repeat
						end if
						end if
					end try
				end repeat
				if codexButton is missing value then error "Could not identify the Codex view in the ChatGPT desktop app. No text was sent."
				perform action "AXPress" of codexButton
				delay 0.5
				set allElements to entire contents of targetWindow
			end if
			set baselineText to ""
			repeat with elementRef in allElements
				try
					set elementRole to role of elementRef as text
					if elementRole is "AXStaticText" or elementRole is "AXTextArea" or elementRole is "AXTextField" or elementRole is "AXWebArea" then
						set elementValue to value of elementRef as text
						if elementValue is not "" then set baselineText to baselineText & linefeed & elementValue
					end if
				end try
			end repeat
			set composer to missing value
			repeat with elementRef in allElements
				try
					set elementRole to role of elementRef as text
				if elementRole is "AXTextArea" or elementRole is "AXTextField" then
						set elementName to name of elementRef as text
						set elementDescription to description of elementRef as text
						if ((elementName & " " & elementDescription) contains "chat") or ((elementName & " " & elementDescription) contains "prompt") or ((elementName & " " & elementDescription) contains "message") or ((elementName & " " & elementDescription) contains "Ask") or ((elementName & " " & elementDescription) contains "Codex") then
							set composer to elementRef
							exit repeat
						end if
					end if
				end try
			end repeat
			if composer is missing value then error "Could not identify the " & appName & " chat input in the Accessibility tree. No text was sent."
			set value of composer to promptText
			set sendButton to missing value
			repeat with elementRef in allElements
				try
					if role of elementRef is "AXButton" then
						set elementName to name of elementRef as text
						set elementDescription to description of elementRef as text
					if ((elementName & " " & elementDescription) contains "Send") or ((elementName & " " & elementDescription) contains "send") or ((elementName & " " & elementDescription) contains "Submit") then
							set sendButton to elementRef
							exit repeat
						end if
					end if
				end try
			end repeat
			if sendButton is missing value then error "Could not identify the Antigravity send button. No text was sent."
			perform action "AXPress" of sendButton
			set beforeText to ""
			set changedText to ""
			set stableTicks to 0
			repeat 720 times
				delay 0.25
				set allElements to entire contents of targetWindow
				set currentText to ""
				set isGenerating to false
				repeat with elementRef in allElements
					try
						if role of elementRef is "AXButton" then
							set buttonName to name of elementRef as text
							ignoring case
								if buttonName contains "stop" or buttonName contains "cancel generation" then set isGenerating to true
							end ignoring
						end if
					end try
				end repeat
				repeat with elementRef in allElements
					try
						set elementRole to role of elementRef as text
						if elementRole is "AXStaticText" or elementRole is "AXTextArea" or elementRole is "AXTextField" or elementRole is "AXWebArea" then
							set elementValue to value of elementRef as text
							if elementValue is not "" then set currentText to currentText & linefeed & elementValue
						end if
					end try
				end repeat
				ignoring case
					if currentText contains "usage limit" or currentText contains "rate limit" or currentText contains "quota exceeded" or currentText contains "too many requests" then
						return "{\"error\":\"AI account quota reached.\",\"code\":\"QUOTA_EXHAUSTED\"}"
					end if
				end ignoring
				if currentText is not beforeText then
					set changedText to do shell script "/usr/bin/python3 -c " & quoted form of "import json,sys; old,new,prompt=sys.argv[1:]; prior=set(old.splitlines()); lines=[line for line in new.splitlines() if line.strip() and line not in prior and prompt not in line]; print(json.dumps({'text':'\\n'.join(lines).strip()}))" & " " & quoted form of baselineText & " " & quoted form of currentText & " " & quoted form of promptText
					set stableTicks to 0
				else if changedText is not "" then
					set stableTicks to stableTicks + 1
				end if
				set beforeText to currentText
				if stableTicks is greater than 3 and changedText is not "" and not isGenerating then
					return changedText
				end if
			end repeat
		end tell
	end tell
	return "{\"error\":\"Antigravity response timed out.\",\"code\":\"RESPONSE_TIMEOUT\"}"
end run
