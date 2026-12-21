# Convive Connect Android 1.2.0 · pruebas internas

El laboratorio solo se activa en una compilación depurable. El servidor de Convive sigue validando el perfil de administrador y su comunidad en /admin/laboratorio-lider. No se despliega código web, no se cambia la base de datos y no se usa el servicio de carros del VPS para la prueba local. Se mantiene la web remota de Capacitor durante el piloto. Esta versión requiere conexión y no se propone para Google Play.

Una ficha agotada se omite sin sustituciones. La revisión final muestra el producto y la cantidad solicitada. Si falta el botón y no hay aviso de stock, se informa por separado.

## Compilar

Desde la raíz con dependencias del repositorio instaladas, JDK 21 y Android SDK 36 con Build Tools 35 o superior, configura JAVA_HOME y ANDROID_HOME. Usa el archivo privado android/app/google-services.json del proyecto correcto para incluir FCM. Sin ese archivo se omite el registro del complemento en la compilación de prueba.

    node android/prepare-debug.cjs

El script sincroniza Capacitor y ejecuta los tests Java y assembleDebug. Salida esperada en android/app/build/outputs/apk/debug/app-debug.apk. No reemplazar una instalación firmada de producción. Antes de preparar cualquier release, volver a sincronizar Capacitor con Firebase configurado. Para comprobar solo la preparación usa --prepare-only.

Pruebas de DOM simuladas sin tráfico de compra, con Node 22 o superior:

    npm --prefix android/tests install --ignore-scripts
    npm --prefix android/tests test

## Prueba en Android

Usar un teléfono de prueba con WebView actualizado compatible con perfiles separados. Sin esa función, el laboratorio se mantiene bloqueado. Usar cuentas ficticias. No introducir medios de pago ni finalizar pedidos.

1. Abrir Convive y validar el regreso desde Google, teclado, Atrás, rotación y el bloqueo biométrico al volver después de 10 segundos. Si hay Firebase, probar permiso y entrega de un aviso de prueba.
2. Verificar que residente y conserje no pueden entrar a la ruta administrativa. Con administrador de una comunidad demo abrir Administración → Laboratorio Líder → Probar Líder en Android. El acceso se comprueba de nuevo contra la página del servidor. Una respuesta inesperada, un cambio de sesión o la salida de la ruta bloquean el ensayo.
3. En Sesión, verificar que abre www.lider.cl/lists. Si el inicio de sesión requiere otro dominio, registrar el bloqueo. La lista de dominios es intencionalmente limitada. No escribir credenciales fuera de Líder.
4. Cerrar y reabrir el laboratorio. Comprobar si Líder conserva la sesión dentro del mismo perfil. Cambiar de cuenta de Convive y comprobar aislamiento. El perfil se separa por sesión de Convive, por lo que al renovar el token puede solicitar acceso de nuevo. Al pasar a segundo plano se cierra el diálogo y se interrumpe el ensayo. Mientras el laboratorio esté abierto, se vuelve a validar el permiso con el servidor a los 4 minutos y 30 segundos. Si falla la comprobación o pasan cinco minutos sin validación, el laboratorio se cierra. La renovación conserva el carro y el progreso.
5. Abrir Ficha y cotejar la leche Colun de 1 L. Confirmar que el carro de prueba está vacío antes de iniciar. El diálogo exige confirmación manual del carro vacío.
6. Elegir 1 producto para intentar dos unidades. Cotejar el resultado con Revisar carro, no con el número de pulsaciones. Vaciar manualmente el carro de prueba en Líder.
7. Elegir 10 productos. Revisar las cantidades del diálogo y confirmar solo con el carro vacío. Si no aparece el botón después de la espera inicial o la tienda informa que el producto no está disponible, se omite esa línea y se continúa. No hay sustituciones automáticas. Si tras pulsar un botón la cantidad es incierta, solo se repite la lectura y luego se revisa el carro. Nunca reiniciar encima de un carro parcial.
8. Registrar si se solicitó verificación. No se reintenta automáticamente. Detener cancela acciones pendientes sin deshacer productos agregados.
9. Comparar cada cantidad con el carro. Las lecturas dependen de la estructura de Líder. El contador no descarta otros productos en el carro. Una coincidencia incompleta requiere revisión manual.
10. Dejar vacío el carro de prueba, usar Borrar sesión y confirmar la desconexión. El botón borra cookies y almacenamiento web del perfil de prueba. No elimina la cuenta ni el carro en los servidores de Líder.

## Registro de aceptación

Anotar modelo Android, versión de WebView, versión de Convive, escenario, cantidades solicitadas y observadas, bloqueos y resultado. No registrar credenciales, cookies o datos personales. No publicar la carga automática hasta probar los escenarios y revisar las condiciones del supermercado.

En Android 15 emulado se probó el script del APK contra las páginas públicas de Líder en perfiles de invitado. El carro de un producto confirmó 2 leches. En la canasta original de diez, el carro confirmó 15 unidades de nueve referencias y se omitió la avena no disponible. No se observó una verificación humana en estos ensayos. La disponibilidad depende de la tienda y de la sesión. Quedan pendientes las pruebas de extremo a extremo con el administrador autenticado y en teléfono físico.
En un segundo ensayo independiente con dos detergentes de 680 g en lugar de las dos avenas, el carro confirmó las diez referencias y 17 unidades exactas sin verificación humana. El cambio solo se hizo en los datos de prueba.
