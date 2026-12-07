import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=b027d982e87f8a43';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=b027d982e87f8a43';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
