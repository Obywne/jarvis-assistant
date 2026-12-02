@echo off
rem Installe l'agent JARVIS : raccourci dans le dossier Demarrage (fenetre reduite), puis lancement.
cd /d "%~dp0"
powershell -NoProfile -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\JARVIS Agent.lnk'); $s.TargetPath = '%~dp0start-agent.cmd'; $s.WorkingDirectory = '%~dp0'; $s.WindowStyle = 7; $s.Description = 'Agent JARVIS (ecran, webcam, jeu)'; $s.Save()"
start "JARVIS Agent" /min "%~dp0start-agent.cmd"
echo Agent JARVIS installe et demarre.
