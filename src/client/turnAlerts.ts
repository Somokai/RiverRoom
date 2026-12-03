import { useEffect, useRef, useState } from 'react';

export function useTurnAlerts(turnKey: string) {
  const supported = typeof Notification !== 'undefined' && window.isSecureContext;
  const [enabled, setEnabled] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState('');
  const notifiedTurn = useRef('');
  const currentTurn = useRef(turnKey);
  currentTurn.current = turnKey;
  const notification = useRef<Notification | null>(null);

  const toggle = async () => {
    if (enabled) { setEnabled(false); return; }
    if (!supported) { setError('Desktop notifications are unavailable in this browser. Tab and table alerts still work.'); return; }
    setRequesting(true); setError('');
    try {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission === 'granted') setEnabled(true);
      else setError('Desktop notifications were not allowed. Enable them in your browser settings; tab and table alerts still work.');
    } catch (reason) {
      setError(reason instanceof Error ? `Unable to enable desktop notifications: ${reason.message}` : 'Unable to enable desktop notifications.');
    } finally { setRequesting(false); }
  };

  useEffect(() => {
    if (!turnKey) return;
    const originalTitle = document.title;
    let timer: ReturnType<typeof setInterval> | undefined;
    const closeNotification = () => { notification.current?.close(); notification.current = null; };
    const stop = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      document.title = originalTitle;
      closeNotification();
    };
    const update = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) { stop(); return; }
      if (timer === undefined) {
        document.title = 'Your turn! - RiverRoom';
        let showTurn = true;
        timer = setInterval(() => {
          showTurn = !showTurn;
          document.title = showTurn ? 'Your turn! - RiverRoom' : originalTitle;
        }, 1500);
      }
      if (!enabled || !supported || notifiedTurn.current === turnKey) return;
      if (Notification.permission !== 'granted') {
        setEnabled(false);
        setError('Desktop notification permission is no longer granted. Tab and table alerts still work.');
        return;
      }
      notifiedTurn.current = turnKey;
      try {
        const alert = new Notification('Your turn - RiverRoom', {
          body: 'Return to the table to choose your action.', tag: 'river-room-turn',
        });
        notification.current = alert;
        alert.onclick = () => {
          if (currentTurn.current === turnKey) window.focus();
          closeNotification();
        };
        alert.onerror = () => {
          setError('Your browser could not display a desktop notification. Tab and table alerts still work.');
          closeNotification();
        };
      } catch (reason) {
        setError(reason instanceof Error ? `Unable to display a desktop notification: ${reason.message}` : 'Unable to display a desktop notification.');
      }
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
      stop();
    };
  }, [turnKey, enabled, supported]);

  return { enabled, supported, requesting, error, toggle };
}
