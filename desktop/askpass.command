#!/usr/bin/osascript
on run argv
    if (count argv) is 0 or item 1 of argv does not contain "password" then error number -128
    return text returned of (display dialog "SSH 登录密码，仅供本次连接使用" with title "LittleCase" default answer "" with hidden answer)
end run
