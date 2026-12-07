import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=edf5e0c46f95b509';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=edf5e0c46f95b509';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
